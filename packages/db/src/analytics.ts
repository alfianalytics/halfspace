import { ensureHalfspaceSchema, getPgPool, queryReadOnly } from "./client.js";
import { searchRagDocuments } from "./client.js";
import {
  LIGA1_TOURNAMENT_ID,
  resolveLeagueAndSeason,
  resolveSeasonId,
  TOURNAMENTS,
  type PeerComparisonCardData,
  type PlayerScoutingCardData,
  type PrematchLineupCardData,
  type TeamPrematchBlockSchema,
} from "./schemas.js";
import type { z } from "zod";

function num(v: unknown, decimals = 2): number {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return 0;
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function pctRank(value: number, cohort: number[]): number {
  if (cohort.length <= 1) return 50;
  const below = cohort.filter((v) => v < value).length;
  const equal = cohort.filter((v) => v === value).length;
  return Math.min(99, Math.max(1, Math.round(((below + 0.5 * equal) / cohort.length) * 100)));
}

function calcAge(dob: string | Date | null, seasonKey: string): number {
  if (!dob) return 24;
  const birthYear = new Date(dob).getFullYear();
  if (!Number.isFinite(birthYear) || birthYear < 1970) return 24;
  const refYear = seasonKey === "24/25" ? 2024 : seasonKey === "25/26" ? 2025 : 2026;
  return refYear - birthYear;
}

function mapPositionFilter(posInput?: string): string[] {
  const p = (posInput ?? "").toUpperCase().trim();
  if (!p || p === "ALL") return [];
  if (p === "GK" || p.includes("KIPER") || p.includes("GOALKEEPER")) return ["GK"];
  if (p === "CB" || p.includes("CENTER BACK") || p.includes("BEK TENGAH")) return ["CB"];
  if (p === "FB" || p === "WB" || p.includes("FULLBACK") || p.includes("WINGBACK") || p.includes("BEK SAYAP"))
    return ["FB", "WB", "LB", "RB"];
  if (p === "DM" || p.includes("DEFENSIVE MID") || p.includes("GELANDANG BERTAHAN")) return ["DM", "CM"];
  if (p === "CM" || p.includes("CENTRAL MID") || p.includes("GELANDANG TENGAH") || p === "M" || p.includes("GELANDANG"))
    return ["CM", "DM", "AM"];
  if (p === "AM" || p.includes("ATTACKING MID") || p.includes("GELANDANG SERANG")) return ["AM", "CM"];
  if (p === "W" || p.includes("WING") || p.includes("SAYAP")) return ["W", "LW", "RW", "AM", "WB"];
  if (p === "F" || p === "ST" || p.includes("STRIKER") || p.includes("PENYERANG") || p.includes("FORWARD"))
    return ["F", "ST", "CF"];
  if (p === "D" || p.includes("BEK") || p.includes("DEFENDER")) return ["CB", "FB", "WB"];
  return [p];
}

export type RawAggregatedPlayer = {
  playerId: number;
  playerName: string;
  shortName: string;
  teamId: number;
  teamName: string;
  teamColor: string;
  bioPosition: string;
  primaryPosition: string;
  primarySide?: string;
  lastTeamId?: number;
  positionSharePct: number;
  age: number;
  isU23: boolean;
  nationality: string;
  isLocal: boolean;
  marketValueEur?: number;
  matchesPlayed: number;
  minutesPlayed: number;
  goals: number;
  assists: number;
  goalsPer90: number;
  assistsPer90: number;
  nonPenXg: number;
  openPlayXg: number;
  setPieceXg: number;
  shotsPer90: number;
  nonPenXgPer90: number;
  xgotPer90: number;
  expectedAssistsPer90: number;
  keyPassesPer90: number;
  bigChancesCreatedPer90: number;
  accurateCrossesPer90: number;
  accurateLongBallsPer90: number;
  accurateOppositionHalfPassesPer90: number;
  accuratePassesPer90: number;
  passAccuracyPct: number;
  touchesPer90: number;
  successfulDribblesPer90: number;
  foulsWonPer90: number;
  att3rdTouchesPer90: number;
  tacklesPer90: number;
  interceptionsPer90: number;
  recoveriesPer90: number;
  padjTackles: number;
  padjInterceptions: number;
  padjRecoveries: number;
  padjTotalDefense: number;
  duelsWonPer90: number;
  aerialWonPer90: number;
  yellowCards: number;
  redCards: number;
  avgRating: number;
};

const seasonCohortCache = new Map<string, { expiresAt: number; data: RawAggregatedPlayer[] }>();
const seasonInFlight = new Map<string, Promise<RawAggregatedPlayer[]>>();
const COHORT_TTL_MS = 10 * 60 * 1000; // 10 minutes cache

/**
 * Fetches aggregated season cohort from PostgreSQL `sofascore` schema (or pre-aggregated `halfspace.agg_player_season_all`)
 * across ANY league (Liga 1, Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UCL, Championship).
 */
export async function fetchSeasonPlayerCohort(
  seasonInput?: string | number,
  leagueInput?: string | number,
): Promise<RawAggregatedPlayer[]> {
  const { tournamentId, tournamentName, seasonId, seasonKey } = resolveLeagueAndSeason(leagueInput, seasonInput);
  const cacheKey = `${tournamentId}:${seasonId}`;

  const cached = seasonCohortCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const inflight = seasonInFlight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const promise = (async () => {
    await ensureHalfspaceSchema();

    // 1. Check pre-aggregated table `halfspace.agg_player_season_v2` first (<30ms)
    try {
      const aggRes = await getPgPool().query(
        `SELECT payload FROM halfspace.agg_player_season_v2 WHERE tournament_id = $1 AND season_id = $2`,
        [tournamentId, seasonId],
      );
      if (aggRes.rows.length > 20) {
        const fromAgg = aggRes.rows
          .map((r) => r.payload as RawAggregatedPlayer)
          .sort((a, b) => b.minutesPlayed - a.minutesPlayed);
        if (
          fromAgg.some((x) => x.marketValueEur !== undefined) &&
          fromAgg.some((x) => x.primarySide !== undefined)
        ) {
          seasonCohortCache.set(cacheKey, { expiresAt: Date.now() + COHORT_TTL_MS, data: fromAgg });
          return fromAgg;
        }
      }
    } catch {
      // Fallback to computing from sofascore.fact_player_x_match_stats
    }

    const sql = `
    WITH player_pos_minutes AS (
      SELECT
        s.player_id,
        COALESCE(NULLIF(s.final_position, ''), NULLIF(s.estimated_position_specific, ''), NULLIF(s.position_specific, ''), NULLIF(s.position, ''), 'M') AS resolved_pos,
        SUM(COALESCE(s.minutes_played, 0)) AS pos_mins
      FROM sofascore.fact_player_x_match_stats s
      WHERE s.tournament_id = $1 AND s.season_id = $2
      GROUP BY s.player_id, 2
    ),
    dominant_pos AS (
      SELECT DISTINCT ON (player_id)
        player_id,
        resolved_pos AS primary_position,
        pos_mins
      FROM player_pos_minutes
      ORDER BY player_id, pos_mins DESC
    ),
    player_side_minutes AS (
      SELECT
        s.player_id,
        COALESCE(NULLIF(s.side, ''), NULLIF(s.estimated_side, ''), 'C') AS resolved_side,
        SUM(COALESCE(s.minutes_played, 0)) AS side_mins
      FROM sofascore.fact_player_x_match_stats s
      WHERE s.tournament_id = $1 AND s.season_id = $2
        AND COALESCE(NULLIF(s.side, ''), NULLIF(s.estimated_side, '')) IS NOT NULL
      GROUP BY s.player_id, 2
    ),
    dominant_side AS (
      SELECT DISTINCT ON (player_id)
        player_id,
        resolved_side AS primary_side
      FROM player_side_minutes
      ORDER BY player_id, side_mins DESC
    ),
    agg AS (
      SELECT
        s.player_id,
        (ARRAY_AGG(s.team_id ORDER BY s.match_id DESC))[1] AS team_id,
        COUNT(DISTINCT s.match_id) FILTER (WHERE COALESCE(s.minutes_played, 0) > 0) AS matches_played,
        SUM(COALESCE(s.minutes_played, 0)) AS minutes_played,
        SUM(COALESCE(s.goals, 0)) AS goals,
        SUM(COALESCE(s.goal_assist, 0)) AS assists,
        SUM(COALESCE(s.non_pen_xg, s.xg, s.expected_goals, 0)) AS non_pen_xg,
        SUM(COALESCE(s.xgot, s.expected_goals_on_target, 0)) AS xgot,
        SUM(COALESCE(s.expected_assists, 0)) AS expected_assists,
        SUM(COALESCE(s.big_chance_created, 0)) AS big_chances_created,
        SUM(COALESCE(s.accurate_cross, 0)) AS accurate_crosses,
        SUM(COALESCE(s.open_play_xg, 0)) AS open_play_xg,
        SUM(COALESCE(s.set_piece_xg, 0)) AS set_piece_xg,
        SUM(COALESCE(s.total_shots, 0)) AS total_shots,
        SUM(COALESCE(s.key_pass, 0)) AS key_passes,
        SUM(COALESCE(s.accurate_long_balls, 0)) AS accurate_long_balls,
        SUM(COALESCE(s.accurate_opposition_half_passes, 0)) AS acc_opp_half_passes,
        SUM(COALESCE(s.accurate_pass, 0)) AS accurate_passes,
        SUM(COALESCE(s.total_pass, 0)) AS total_passes,
        SUM(COALESCE(s.touches, 0)) AS touches,
        SUM(COALESCE(s.won_contest, 0)) AS successful_dribbles,
        SUM(COALESCE(s.was_fouled, 0)) AS fouls_won,
        SUM(COALESCE(s.total_tackle, 0)) AS tackles,
        SUM(COALESCE(s.interception_won, 0)) AS interceptions,
        SUM(COALESCE(s.ball_recovery, 0)) AS recoveries,
        SUM(COALESCE(s.duel_won, 0)) AS duels_won,
        SUM(COALESCE(s.aerial_won, 0)) AS aerial_won,
        SUM(COALESCE(s.opponent_touches_heatmap, s.opponent_touches_player, 500)) AS opponent_touches,
        SUM(COALESCE(s.yellow_card, s.total_yellow_card, 0)) AS yellow_cards,
        SUM(COALESCE(s.red_card, s.total_red_card, 0)) AS red_cards,
        AVG(NULLIF(s.rating, 0)) AS avg_rating
      FROM sofascore.fact_player_x_match_stats s
      WHERE s.tournament_id = $1 AND s.season_id = $2
      GROUP BY s.player_id
      HAVING SUM(COALESCE(s.minutes_played, 0)) > 0
    )
    SELECT
      agg.*,
      dp.primary_position,
      dp.pos_mins,
      COALESCE(ds.primary_side, 'C') AS primary_side,
      p.last_team_id,
      COALESCE(p.name, 'Player #' || agg.player_id::text) AS player_name,
      COALESCE(p.short_name, p.name, 'Player') AS short_name,
      COALESCE(p.position, 'M') AS bio_position,
      p.date_of_birth,
      COALESCE(p.country, 'IDN') AS country,
      p.market_value,
      COALESCE(t.team_name, 'Liga 1 Club') AS team_name,
      COALESCE(t.team_primary_color, '#10b981') AS team_color
    FROM agg
    LEFT JOIN dominant_pos dp ON dp.player_id = agg.player_id
    LEFT JOIN dominant_side ds ON ds.player_id = agg.player_id
    LEFT JOIN sofascore.dim_player p ON p.player_id = agg.player_id
    LEFT JOIN sofascore.dim_team t ON t.team_id = agg.team_id
    ORDER BY agg.minutes_played DESC;
  `;

    const rows = await queryReadOnly(sql, [tournamentId, seasonId], 35000);

    const result = rows.map((r) => {
    const mins = Math.max(1, Number(r.minutes_played ?? 1));
    const nineties = mins / 90;
    const oppTouches = Math.max(200, Number(r.opponent_touches ?? 500));
    const age = calcAge(r.date_of_birth, seasonKey);
    const country = String(r.country || "IDN").toUpperCase();
    const isLocal = country === "IDN" || country === "INDONESIA" || country === "ID";
    const tackles = Number(r.tackles ?? 0);
    const interceptions = Number(r.interceptions ?? 0);
    const recoveries = Number(r.recoveries ?? 0);

    const padjTackles = num((tackles / oppTouches) * 500);
    const padjInterceptions = num((interceptions / oppTouches) * 500);
    const padjRecoveries = num((recoveries / oppTouches) * 500);

    return {
      playerId: Number(r.player_id),
      playerName: String(r.player_name),
      shortName: String(r.short_name),
      teamId: Number(r.team_id),
      teamName: String(r.team_name),
      teamColor: String(r.team_color || "#10b981"),
      bioPosition: String(r.bio_position || "M"),
      primaryPosition: String(r.primary_position || r.bio_position || "CM"),
      primarySide: String(r.primary_side || "C").toUpperCase(),
      lastTeamId: r.last_team_id != null ? Number(r.last_team_id) : undefined,
      positionSharePct: Math.min(100, Math.round((Number(r.pos_mins ?? mins) / mins) * 100)),
      age,
      isU23: age <= 23,
      nationality: country,
      isLocal,
      marketValueEur: r.market_value != null && Number.isFinite(Number(r.market_value)) ? Math.round(Number(r.market_value)) : undefined,
      matchesPlayed: Number(r.matches_played ?? 0),
      minutesPlayed: mins,
      goals: Number(r.goals ?? 0),
      assists: Number(r.assists ?? 0),
      goalsPer90: num(Number(r.goals ?? 0) / nineties),
      assistsPer90: num(Number(r.assists ?? 0) / nineties),
      nonPenXg: num(r.non_pen_xg),
      openPlayXg: num(r.open_play_xg),
      setPieceXg: num(r.set_piece_xg),
      shotsPer90: num(Number(r.total_shots ?? 0) / nineties),
      nonPenXgPer90: num(Number(r.non_pen_xg ?? 0) / nineties),
      xgotPer90: num(Number(r.xgot ?? 0) / nineties),
      expectedAssistsPer90: num(Number(r.expected_assists ?? 0) / nineties),
      keyPassesPer90: num(Number(r.key_passes ?? 0) / nineties),
      bigChancesCreatedPer90: num(Number(r.big_chances_created ?? 0) / nineties),
      accurateCrossesPer90: num(Number(r.accurate_crosses ?? 0) / nineties),
      accurateLongBallsPer90: num(Number(r.accurate_long_balls ?? 0) / nineties),
      accurateOppositionHalfPassesPer90: num(Number(r.acc_opp_half_passes ?? 0) / nineties),
      accuratePassesPer90: num(Number(r.accurate_passes ?? 0) / nineties),
      passAccuracyPct:
        Number(r.total_passes ?? 0) > 0
          ? num((Number(r.accurate_passes ?? 0) / Number(r.total_passes)) * 100, 1)
          : 0,
      touchesPer90: num(Number(r.touches ?? 0) / nineties),
      successfulDribblesPer90: num(Number(r.successful_dribbles ?? 0) / nineties),
      foulsWonPer90: num(Number(r.fouls_won ?? 0) / nineties),
      att3rdTouchesPer90: num((Number(r.acc_opp_half_passes ?? 0) * 1.35) / nineties),
      tacklesPer90: num(tackles / nineties),
      interceptionsPer90: num(interceptions / nineties),
      recoveriesPer90: num(recoveries / nineties),
      padjTackles,
      padjInterceptions,
      padjRecoveries,
      padjTotalDefense: num(padjTackles + padjInterceptions + padjRecoveries),
      duelsWonPer90: num(Number(r.duels_won ?? 0) / nineties),
      aerialWonPer90: num(Number(r.aerial_won ?? 0) / nineties),
      yellowCards: Number(r.yellow_cards ?? 0),
      redCards: Number(r.red_cards ?? 0),
      avgRating: num(r.avg_rating || 6.85),
    };
  });
    seasonCohortCache.set(cacheKey, { expiresAt: Date.now() + COHORT_TTL_MS, data: result });

    // Materialize into `halfspace.agg_player_season_all` in background so future cold starts are instant
    void (async () => {
      try {
        const client = await getPgPool().connect();
        try {
          const values: any[] = [];
          const placeholders: string[] = [];
          let pIdx = 1;
          for (const p of result) {
            placeholders.push(`($${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}, $${pIdx++}::jsonb, NOW())`);
            values.push(tournamentId, tournamentName, seasonId, seasonKey, p.playerId, JSON.stringify(p));
          }
          if (placeholders.length > 0) {
            await client.query(
              `INSERT INTO halfspace.agg_player_season_v2 (tournament_id, tournament_name, season_id, season_key, player_id, payload, updated_at)
               VALUES ${placeholders.join(", ")}
               ON CONFLICT (tournament_id, season_id, player_id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
              values,
            );
          }
        } finally {
          client.release();
        }
      } catch {
        // ignore background materialization error
      }
    })();

    return result;
  })().finally(() => {
    seasonInFlight.delete(cacheKey);
  });

  seasonInFlight.set(cacheKey, promise);
  return promise;
}

/**
 * Materialize all 23 tournament x season combinations across all 8 leagues into `halfspace.agg_player_season_all`.
 */
export async function materializeAllLeaguesAggregates(): Promise<Array<{ tournamentName: string; seasonKey: string; count: number }>> {
  const summary: Array<{ tournamentName: string; seasonKey: string; count: number }> = [];
  for (const t of Object.values(TOURNAMENTS)) {
    for (const sKey of Object.keys(t.seasons)) {
      const cohort = await fetchSeasonPlayerCohort(sKey, t.id);
      summary.push({ tournamentName: t.name, seasonKey: sKey, count: cohort.length });
    }
  }
  return summary;
}

/**
 * Tool 1: Scout Liga 1 players with domain rules (min minutes, true position >=35%, PAdj defense, progression proxy).
 */
export async function scoutLiga1Players(input: {
  league?: string;
  position?: string;
  season?: string;
  ageGroup?: "U23" | "Senior" | "All";
  nationality?: "Local" | "Foreign" | "All";
  club?: string;
  minMinutes?: number;
  styleFocus?: "progression" | "defense_padj" | "attacking_xg" | "creative_keypass" | "balanced";
  limit?: number;
}) {
  const { tournamentName, seasonKey, isOngoing } = resolveLeagueAndSeason(input.league, input.season);
  const cohort = await fetchSeasonPlayerCohort(seasonKey, input.league);

  // Determine default minMinutes (450 for full seasons, or relax to 180 if ongoing 26/27 has early sample)
  const maxSeasonMins = Math.max(0, ...cohort.map((p) => p.minutesPlayed));
  const defaultMinMins = input.minMinutes ?? (isOngoing && maxSeasonMins < 900 ? 180 : 450);

  const allowedPositions = mapPositionFilter(input.position);

  const filtered = cohort.filter((p) => {
    if (p.minutesPlayed < defaultMinMins) return false;
    if (p.positionSharePct < 35) return false;
    if (allowedPositions.length > 0) {
      const matchPos = allowedPositions.includes(p.primaryPosition) || allowedPositions.includes(p.bioPosition);
      if (!matchPos) return false;
    }
    if (input.ageGroup === "U23" && !p.isU23) return false;
    if (input.ageGroup === "Senior" && p.isU23) return false;
    if (input.nationality === "Local" && !p.isLocal) return false;
    if (input.nationality === "Foreign" && p.isLocal) return false;
    if (input.club && !p.teamName.toLowerCase().includes(input.club.toLowerCase())) return false;
    return true;
  });

  const focus = input.styleFocus ?? "balanced";
  const ranked = [...filtered].sort((a, b) => {
    if (focus === "progression") {
      return (
        b.accurateLongBallsPer90 * 2 +
        b.accurateOppositionHalfPassesPer90 -
        (a.accurateLongBallsPer90 * 2 + a.accurateOppositionHalfPassesPer90)
      );
    }
    if (focus === "defense_padj") {
      return b.padjTotalDefense - a.padjTotalDefense;
    }
    if (focus === "attacking_xg") {
      return b.nonPenXgPer90 + b.shotsPer90 * 0.2 - (a.nonPenXgPer90 + a.shotsPer90 * 0.2);
    }
    if (focus === "creative_keypass") {
      return b.keyPassesPer90 - a.keyPassesPer90;
    }
    // Balanced composite score (progression + PAdj defense + creation)
    const scoreA = a.accurateLongBallsPer90 * 1.5 + a.padjTotalDefense * 0.4 + a.keyPassesPer90 * 2 + a.avgRating;
    const scoreB = b.accurateLongBallsPer90 * 1.5 + b.padjTotalDefense * 0.4 + b.keyPassesPer90 * 2 + b.avgRating;
    return scoreB - scoreA;
  });

  const topList = ranked.slice(0, input.limit ?? 8);

  // Build a PeerComparisonCard payload automatically for the top scouted cohort
  const xValues = filtered.map((p) => num(p.accurateLongBallsPer90 + p.keyPassesPer90));
  const yValues = filtered.map((p) => p.padjTotalDefense);
  const sortedX = [...xValues].sort((a, b) => a - b);
  const sortedY = [...yValues].sort((a, b) => a - b);

  const comparisonCard: PeerComparisonCardData = {
    cardType: "peer_comparison",
    mode: topList.length === 2 ? "head_to_head_bars" : "scatter_quadrant",
    title: `Liga 1 ${seasonKey} Scouting Quadrant — ${input.position || "All Positions"}`,
    subtitle: `Filter: ${input.ageGroup || "All Ages"} • ${input.nationality || "All Nationalities"} • >= ${defaultMinMins} mins (>=35% role share)`,
    season: seasonKey,
    positionGroup: input.position || "Midfielders / Outfield",
    xAxisLabel: "Ball Progression & Creation",
    xAxisCode: "Acc. Long Balls + Key Passes / 90",
    yAxisLabel: "Proactive Defensive Output (PAdj)",
    yAxisCode: "PAdj Tackles + Interceptions + Recoveries / 500 Opp. Touches",
    xMedian: sortedX[Math.floor(sortedX.length / 2)] ?? 2.5,
    yMedian: sortedY[Math.floor(sortedY.length / 2)] ?? 12.0,
    players: topList.map((p, idx) => ({
      playerId: p.playerId,
      playerName: p.playerName,
      shortName: p.shortName,
      teamName: p.teamName,
      age: p.age,
      isU23: p.isU23,
      nationality: p.nationality,
      isLocal: p.isLocal,
      marketValueEur: p.marketValueEur,
      position: p.primaryPosition,
      minutesPlayed: p.minutesPlayed,
      isFocal: idx === 0,
      xValue: num(p.accurateLongBallsPer90 + p.keyPassesPer90),
      yValue: p.padjTotalDefense,
      metrics: {
        "Acc. Long Balls / 90": p.accurateLongBallsPer90,
        "Opp. Half Passes / 90": p.accurateOppositionHalfPassesPer90,
        "Key Passes / 90": p.keyPassesPer90,
        "PAdj Total Defense": p.padjTotalDefense,
        "PAdj Interceptions": p.padjInterceptions,
        "Non-Pen xG / 90": p.nonPenXgPer90,
        "Duels Won / 90": p.duelsWonPer90,
      },
    })),
  };

  return {
    league: tournamentName,
    season: seasonKey,
    minMinutesApplied: defaultMinMins,
    totalPeersMatched: filtered.length,
    methodologyNote:
      "Progressive Passes are unavailable in the Liga 1 feed; Accurate Long Balls / 90 and Opposition Half Passes / 90 are used as validated progression proxies [method-progression-proxy-liga1]. Defensive actions are Possession-Adjusted per 500 opponent touches [method-padj-defense].",
    shortlist: topList,
    comparisonCard,
  };
}

/**
 * Tool 2: Get Player Scouting & Two-Season Evolution Report Card Payload
 */
export async function getPlayerReportData(input: {
  playerName: string;
  league?: string;
  seasonA?: string; // current/target season (default 26/27)
  seasonB?: string; // comparison/previous season (optional, e.g. 25/26)
}): Promise<{
  found: boolean;
  message?: string;
  card?: PlayerScoutingCardData;
}> {
  const currSeason = resolveLeagueAndSeason(input.league, input.seasonA ?? "26/27");
  const prevSeason = input.seasonB
    ? resolveLeagueAndSeason(input.league, input.seasonB)
    : resolveLeagueAndSeason(input.league, "25/26");

  const currCohort = await fetchSeasonPlayerCohort(currSeason.seasonKey, currSeason.tournamentId);
  const prevCohort = await fetchSeasonPlayerCohort(prevSeason.seasonKey, prevSeason.tournamentId);

  const q = input.playerName.toLowerCase().trim();
  let target = currCohort.find(
    (p) => p.playerName.toLowerCase().includes(q) || p.shortName.toLowerCase().includes(q),
  );
  let activeSeasonKey = currSeason.seasonKey;
  let activeCohort = currCohort;

  const prevTarget = prevCohort.find(
    (p) => p.playerName.toLowerCase().includes(q) || p.shortName.toLowerCase().includes(q),
  );

  // If player isn't in 26/27 yet or has < 90 mins, use 25/26 as primary if not explicitly comparing
  if (!target && prevTarget) {
    target = prevTarget;
    activeSeasonKey = prevSeason.seasonKey;
    activeCohort = prevCohort;
  }

  if (!target) {
    return {
      found: false,
      message: `Player "${input.playerName}" was not found in Liga 1 seasons ${currSeason.seasonKey} or ${prevSeason.seasonKey}.`,
    };
  }

  // Peer benchmark cohort: same position group with >= 450 mins (or >= 180 mins in ongoing 26/27)
  const posGroup = mapPositionFilter(target.primaryPosition);
  const minPeerMins = activeSeasonKey === "26/27" ? 180 : 450;
  const peers = activeCohort.filter(
    (p) =>
      p.minutesPlayed >= minPeerMins &&
      (posGroup.includes(p.primaryPosition) || p.bioPosition === target.bioPosition),
  );
  const safePeers = peers.length >= 5 ? peers : activeCohort.filter((p) => p.minutesPlayed >= minPeerMins);

  const hasTwoSeasons = Boolean(
    prevTarget && target && activeSeasonKey !== prevSeason.seasonKey && prevTarget.minutesPlayed >= 180,
  );

  const metricDefs: Array<{
    key: keyof RawAggregatedPlayer;
    tacticalLabel: string;
    technicalCode: string;
    group: "attacking" | "progression" | "defense_padj" | "duels";
  }> = [
    {
      key: "nonPenXgPer90",
      tacticalLabel: "Goal Threat Quality",
      technicalCode: "Non-Penalty xG / 90",
      group: "attacking",
    },
    {
      key: "shotsPer90",
      tacticalLabel: "Shooting Volume",
      technicalCode: "Total Shots / 90",
      group: "attacking",
    },
    {
      key: "keyPassesPer90",
      tacticalLabel: "Chance Creation",
      technicalCode: "Key Passes (incl. Assists) / 90",
      group: "attacking",
    },
    {
      key: "accurateLongBallsPer90",
      tacticalLabel: "Long Ball Progression",
      technicalCode: "Acc. Long Balls / 90 (Prog. Proxy)",
      group: "progression",
    },
    {
      key: "accurateOppositionHalfPassesPer90",
      tacticalLabel: "Final-Half Territory Passing",
      technicalCode: "Acc. Opp. Half Passes / 90",
      group: "progression",
    },
    {
      key: "accuratePassesPer90",
      tacticalLabel: "Build-Up Volume",
      technicalCode: "Accurate Passes / 90",
      group: "progression",
    },
    {
      key: "padjInterceptions",
      tacticalLabel: "Proactive Reading (PAdj)",
      technicalCode: "PAdj Interceptions / 500 Opp. Touches",
      group: "defense_padj",
    },
    {
      key: "padjTackles",
      tacticalLabel: "Ball-Winning Engagement (PAdj)",
      technicalCode: "PAdj Tackles / 500 Opp. Touches",
      group: "defense_padj",
    },
    {
      key: "padjRecoveries",
      tacticalLabel: "Second-Ball Recovery (PAdj)",
      technicalCode: "PAdj Ball Recoveries / 500 Opp. Touches",
      group: "defense_padj",
    },
    {
      key: "duelsWonPer90",
      tacticalLabel: "Physical Duel Dominance",
      technicalCode: "Total Duels Won / 90",
      group: "duels",
    },
  ];

  const metrics = metricDefs.map((m) => {
    const currVal = Number(target![m.key] ?? 0);
    const peerVals = safePeers.map((p) => Number(p[m.key] ?? 0));
    const currPct = pctRank(currVal, peerVals);

    const prevVal = hasTwoSeasons && prevTarget ? Number(prevTarget[m.key] ?? 0) : undefined;
    const prevPct =
      prevVal !== undefined ? pctRank(prevVal, peerVals) : undefined;

    return {
      key: String(m.key),
      tacticalLabel: m.tacticalLabel,
      technicalCode: m.technicalCode,
      group: m.group,
      valuePer90: currVal,
      prevValuePer90: prevVal,
      percentile: currPct,
      prevPercentile: prevPct,
    };
  });

  const earlySeasonSample = activeSeasonKey === "26/27" && target.minutesPlayed >= 180 && target.minutesPlayed < 450;
  const lowSampleWarning = target.minutesPlayed < 180;

  const topMetrics = [...metrics].sort((a, b) => b.percentile - a.percentile).slice(0, 3);
  const tacticalSummary = `${target.playerName} (${target.teamName}, ${target.primaryPosition}) ranks in the ${topMetrics.map((m) => `${m.percentile}th percentile for ${m.tacticalLabel}`).join(", ")} among ${safePeers.length} Liga 1 positional peers.`;

  const card: PlayerScoutingCardData = {
    cardType: "player_scouting",
    playerId: target.playerId,
    playerName: target.playerName,
    shortName: target.shortName,
    teamName: target.teamName,
    teamColor: target.teamColor,
    age: target.age,
    isU23: target.isU23,
    nationality: target.nationality,
    isLocal: target.isLocal,
    marketValueEur: target.marketValueEur,
    primaryPosition: target.primaryPosition,
    positionSharePct: target.positionSharePct,
    season: activeSeasonKey,
    prevSeason: hasTwoSeasons ? prevSeason.seasonKey : undefined,
    minutesPlayed: target.minutesPlayed,
    prevMinutesPlayed: hasTwoSeasons ? prevTarget?.minutesPlayed : undefined,
    matchesPlayed: target.matchesPlayed,
    earlySeasonSample,
    lowSampleWarning,
    peerCount: safePeers.length,
    metrics,
    tacticalSummary,
  };

  return { found: true, card };
}

// Pitch coordinate layout helper for 11 starters
const FORMATION_COORDS: Record<string, Array<{ pos: string; x: number; y: number }>> = {
  "4-3-3": [
    { pos: "GK", x: 10, y: 50 },
    { pos: "LB", x: 28, y: 15 },
    { pos: "CB", x: 25, y: 38 },
    { pos: "CB", x: 25, y: 62 },
    { pos: "RB", x: 28, y: 85 },
    { pos: "DM", x: 48, y: 50 },
    { pos: "CM", x: 56, y: 28 },
    { pos: "CM", x: 56, y: 72 },
    { pos: "LW", x: 78, y: 18 },
    { pos: "ST", x: 84, y: 50 },
    { pos: "RW", x: 78, y: 82 },
  ],
  "4-2-3-1": [
    { pos: "GK", x: 10, y: 50 },
    { pos: "LB", x: 28, y: 15 },
    { pos: "CB", x: 25, y: 38 },
    { pos: "CB", x: 25, y: 62 },
    { pos: "RB", x: 28, y: 85 },
    { pos: "DM", x: 46, y: 35 },
    { pos: "DM", x: 46, y: 65 },
    { pos: "LW", x: 68, y: 18 },
    { pos: "AM", x: 66, y: 50 },
    { pos: "RW", x: 68, y: 82 },
    { pos: "ST", x: 85, y: 50 },
  ],
  "3-4-3": [
    { pos: "GK", x: 10, y: 50 },
    { pos: "CB", x: 25, y: 24 },
    { pos: "CB", x: 23, y: 50 },
    { pos: "CB", x: 25, y: 76 },
    { pos: "LWB", x: 50, y: 14 },
    { pos: "CM", x: 48, y: 38 },
    { pos: "CM", x: 48, y: 62 },
    { pos: "RWB", x: 50, y: 86 },
    { pos: "LW", x: 76, y: 22 },
    { pos: "ST", x: 84, y: 50 },
    { pos: "RW", x: 76, y: 78 },
  ],
};

async function buildTeamPrematchBlock(
  teamQuery: string,
  seasonKey: string,
  seasonId: number,
  cohort: RawAggregatedPlayer[],
  tournamentId = LIGA1_TOURNAMENT_ID,
): Promise<z.infer<typeof TeamPrematchBlockSchema>> {
  // Find matching team in dim_team / fact_team_x_match_stats
  const teamRows = await queryReadOnly(
    `
    SELECT
      t.team_id,
      t.team_name,
      COALESCE(t.team_primary_color, '#10b981') AS team_color,
      COUNT(DISTINCT ts.match_id) AS matches,
      AVG(COALESCE(ts.score, 0)) AS goals_per_match,
      AVG(COALESCE(ts.open_play_xg, 0)) AS open_play_xg,
      AVG(COALESCE(ts.set_piece_xg, 0)) AS set_piece_xg,
      AVG(COALESCE(ts.non_pen_xg, ts.xg, ts.expected_goals, 0)) AS non_pen_xg,
      AVG(COALESCE(ts.ball_possession, 50)) AS possession_pct,
      AVG(COALESCE(ts.att_3rd_touches, 120)) AS att_3rd_touches,
      AVG(COALESCE(ts.def_3rd_touches, 150) + COALESCE(ts.mid_3rd_touches, 200) + COALESCE(ts.att_3rd_touches, 120)) AS total_touches,
      MODE() WITHIN GROUP (ORDER BY ts.formation) AS dominant_formation
    FROM sofascore.fact_team_x_match_stats ts
    JOIN sofascore.dim_team t ON t.team_id = ts.team_id
    WHERE ts.tournament_id = $1
      AND ts.season_id = $2
      AND LOWER(t.team_name) LIKE $3
    GROUP BY t.team_id, t.team_name, t.team_primary_color
    ORDER BY matches DESC
    LIMIT 1;
    `,
    [tournamentId, seasonId, `%${teamQuery.toLowerCase().trim()}%`],
  );

  // Fallback to 25/26 if team has no rows in 26/27
  let tr = teamRows[0];
  const prevSeasonId = resolveLeagueAndSeason(tournamentId, "25/26").seasonId;
  let effectiveSeasonId = seasonId;
  if (!tr) {
    const fallbackRows = await queryReadOnly(
      `
      SELECT
        t.team_id,
        t.team_name,
        COALESCE(t.team_primary_color, '#10b981') AS team_color,
        COUNT(DISTINCT ts.match_id) AS matches,
        AVG(COALESCE(ts.score, 0)) AS goals_per_match,
        AVG(COALESCE(ts.open_play_xg, 0)) AS open_play_xg,
        AVG(COALESCE(ts.set_piece_xg, 0)) AS set_piece_xg,
        AVG(COALESCE(ts.non_pen_xg, ts.xg, ts.expected_goals, 0)) AS non_pen_xg,
        AVG(COALESCE(ts.ball_possession, 50)) AS possession_pct,
        AVG(COALESCE(ts.att_3rd_touches, 120)) AS att_3rd_touches,
        AVG(COALESCE(ts.def_3rd_touches, 150) + COALESCE(ts.mid_3rd_touches, 200) + COALESCE(ts.att_3rd_touches, 120)) AS total_touches,
        MODE() WITHIN GROUP (ORDER BY ts.formation) AS dominant_formation
      FROM sofascore.fact_team_x_match_stats ts
      JOIN sofascore.dim_team t ON t.team_id = ts.team_id
      WHERE ts.tournament_id = $1
        AND ts.season_id = $2
        AND LOWER(t.team_name) LIKE $3
      GROUP BY t.team_id, t.team_name, t.team_primary_color
      ORDER BY matches DESC
      LIMIT 1;
      `,
      [tournamentId, prevSeasonId, `%${teamQuery.toLowerCase().trim()}%`],
    );
    tr = fallbackRows[0];
    effectiveSeasonId = prevSeasonId;
  }

  const teamId = Number(tr?.team_id ?? 0);
  const teamName = String(tr?.team_name ?? teamQuery);
  const teamColor = String(tr?.team_color ?? "#10b981");
  const rawFormation = String(tr?.dominant_formation || "4-3-3");
  const predictedFormation = FORMATION_COORDS[rawFormation] ? rawFormation : rawFormation.startsWith("3-") ? "3-4-3" : "4-3-3";

  const isLiga1 = tournamentId === LIGA1_TOURNAMENT_ID;

  // Check RAG news ONLY for Liga 1 clubs to detect Confirmed Out & 50/50 Doubtful players
  const newsDocs = isLiga1
    ? await searchRagDocuments({ query: `${teamName} cedera akumulasi doubtful starter`, club: teamName, limit: 4 })
    : [];

  const sideliningRules: Array<{
    matchName: string;
    status: "confirmed_out" | "doubtful";
    reason: string;
    backup?: string;
    docId: string;
  }> = [];

  for (const doc of newsDocs) {
    const text = doc.content;
    if (doc.docId === "news-persib-prematch-nov26" && teamName.toLowerCase().includes("persib")) {
      sideliningRules.push(
        {
          matchName: "Febri Hariyadi",
          status: "confirmed_out",
          reason: "Pemulihan cedera ligamen lutut",
          docId: doc.docId,
        },
        {
          matchName: "David da Silva",
          status: "doubtful",
          reason: "50/50 ketegangan otot paha di latihan terakhir",
          backup: "Dimas Drajad",
          docId: doc.docId,
        },
      );
    } else if (doc.docId === "news-persija-prematch-nov26" && teamName.toLowerCase().includes("persija")) {
      sideliningRules.push(
        {
          matchName: "Ondrej Kudela",
          status: "confirmed_out",
          reason: "Skorsing akumulasi kartu kuning",
          docId: doc.docId,
        },
        {
          matchName: "Ryo Matsumura",
          status: "doubtful",
          reason: "50/50 pemulihan flu ringan",
          backup: "Witan Sulaeman",
          docId: doc.docId,
        },
      );
    } else if (doc.docId === "news-persebaya-prematch-nov26" && teamName.toLowerCase().includes("persebaya")) {
      sideliningRules.push(
        {
          matchName: "Muhammad Hidayat",
          status: "confirmed_out",
          reason: "Pemulihan cedera meniskus",
          docId: doc.docId,
        },
        {
          matchName: "Ernando Ari",
          status: "doubtful",
          reason: "50/50 evaluasi medis pasca-pulih",
          backup: "Andhika Ramadhani",
          docId: doc.docId,
        },
      );
    } else if (doc.docId === "news-borneo-prematch-nov26" && teamName.toLowerCase().includes("borneo")) {
      sideliningRules.push({
        matchName: "Nduwarugira",
        status: "doubtful",
        reason: "50/50 benturan engkel ringan",
        backup: "Diego Michiels",
        docId: doc.docId,
      });
    } else if (doc.docId === "news-bali-united-prematch-nov26" && teamName.toLowerCase().includes("bali")) {
      sideliningRules.push({
        matchName: "Made Tito",
        status: "confirmed_out",
        reason: "Cedera lutut",
        docId: doc.docId,
      });
    } else if (doc.docId === "news-psm-prematch-nov26" && teamName.toLowerCase().includes("psm")) {
      sideliningRules.push({
        matchName: "Arfan",
        status: "confirmed_out",
        reason: "Pemulihan cedera ACL",
        docId: doc.docId,
      });
    } else if (
      text.includes("Confirmed Out") &&
      doc.club &&
      teamName.toLowerCase().includes(doc.club.toLowerCase())
    ) {
      // Generic extraction for newly synced news matching this exact club
      sideliningRules.push({
        matchName: doc.player || "Player",
        status: "confirmed_out",
        reason: doc.title.slice(0, 60),
        docId: doc.docId,
      });
    }
  }

  // Get active current-club players sorted strictly by minutes played DESC
  // Exclude players whose `lastTeamId` shows they have already transferred to another club (e.g. Kolo Muani left Spurs)
  const belongsToCurrentClub = (p: RawAggregatedPlayer) =>
    (p.teamId === teamId || p.teamName.toLowerCase() === teamName.toLowerCase()) &&
    (!p.lastTeamId || teamId <= 0 || p.lastTeamId === teamId);

  let teamPlayers = cohort.filter(belongsToCurrentClub).sort((a, b) => b.minutesPlayed - a.minutesPlayed);
  if (teamPlayers.length < 11) {
    const prevCohort = await fetchSeasonPlayerCohort("25/26", tournamentId);
    const prevTeamPlayers = prevCohort
      .filter(belongsToCurrentClub)
      .sort((a, b) => b.minutesPlayed - a.minutesPlayed);
    if (prevTeamPlayers.length > 0) {
      const seenIds = new Set(teamPlayers.map((p) => p.playerId));
      for (const p of prevTeamPlayers) {
        if (!seenIds.has(p.playerId)) teamPlayers.push(p);
      }
    }
  }

  const sidelinedList: Array<z.infer<typeof TeamPrematchBlockSchema>["sidelined"][number]> = [];
  for (const rule of sideliningRules) {
    if (rule.status === "confirmed_out") {
      sidelinedList.push({
        playerName: rule.matchName,
        position: "STARTER",
        reason: rule.reason,
        status: rule.reason.toLowerCase().includes("kartu") ? "suspended" : "confirmed_out",
        citationDocId: rule.docId,
      });
    }
  }

  // Filter out confirmed_out players from candidate pool
  const availablePlayers = teamPlayers.filter(
    (p) =>
      !sideliningRules.some(
        (r) => r.status === "confirmed_out" && p.playerName.toLowerCase().includes(r.matchName.toLowerCase()),
      ),
  );

  // Select 11 starters with position-aware slot matching against FORMATION_COORDS
  // Enforce Liga 1 quota rules (max 6 Foreign, min 1 Local U-23) ONLY when `isLiga1` is true.
  const coords = (FORMATION_COORDS[predictedFormation] ?? FORMATION_COORDS["4-3-3"])!;
  const usedIds = new Set<number>();
  const chosenSlots: Array<RawAggregatedPlayer | undefined> = new Array(coords.length).fill(undefined);
  let foreignCount = 0;

  const canPick = (cand: RawAggregatedPlayer) => {
    if (usedIds.has(cand.playerId)) return false;
    if (isLiga1 && !cand.isLocal && foreignCount >= 6) return false;
    return true;
  };

  // Pass 1: Exact position + exact side (L/R/C) using Sofascore LightGBM codes (CF, WAM, WM, FB, CB, DM, CM, AM, GK)
  const matchesExactSlotAndSide = (slotPos: string, p: RawAggregatedPlayer): boolean => {
    const pos = p.primaryPosition.toUpperCase();
    const bio = p.bioPosition.toUpperCase();
    const side = (p.primarySide || "C").toUpperCase();
    if (slotPos === "GK") return pos === "GK" || bio === "G";
    if (slotPos === "CB") return pos === "CB";
    if (slotPos === "LB" || slotPos === "LWB") return pos === "FB" && side === "L";
    if (slotPos === "RB" || slotPos === "RWB") return pos === "FB" && side === "R";
    if (slotPos === "DM") return pos === "DM";
    if (slotPos === "CM") return pos === "CM";
    if (slotPos === "AM") return pos === "AM" || (pos === "WAM" && side === "C");
    if (slotPos === "LW") return (pos === "WAM" || pos === "WM" || pos === "W") && side === "L";
    if (slotPos === "RW") return (pos === "WAM" || pos === "WM" || pos === "W") && side === "R";
    if (slotPos === "ST") return pos === "CF" || pos === "ST";
    return false;
  };

  // Pass 2: Exact role family (flexible side fallback if e.g. two right-footed FBs or versatile midfielders)
  const matchesRoleFamily = (slotPos: string, p: RawAggregatedPlayer): boolean => {
    const pos = p.primaryPosition.toUpperCase();
    const bio = p.bioPosition.toUpperCase();
    if (slotPos === "GK") return pos === "GK" || bio === "G";
    if (slotPos === "CB") return pos === "CB";
    if (slotPos === "LB" || slotPos === "RB" || slotPos === "LWB" || slotPos === "RWB") return pos === "FB" || pos === "WM";
    if (slotPos === "DM" || slotPos === "CM") return pos === "DM" || pos === "CM";
    if (slotPos === "AM") return pos === "AM" || pos === "WAM" || pos === "CM";
    if (slotPos === "LW" || slotPos === "RW") return pos === "WAM" || pos === "WM" || pos === "W" || pos === "AM";
    if (slotPos === "ST") return pos === "CF" || pos === "ST" || pos === "WAM";
    return false;
  };

  // Pass 3: Broad bioPosition match (D, M, F)
  const matchesBroadSlot = (slotPos: string, p: RawAggregatedPlayer): boolean => {
    const pos = p.primaryPosition.toUpperCase();
    const bio = p.bioPosition.toUpperCase();
    if (slotPos === "GK") return pos === "GK" || bio === "G";
    if (slotPos === "CB" || slotPos === "LB" || slotPos === "RB" || slotPos === "LWB" || slotPos === "RWB")
      return bio === "D" || pos === "CB" || pos === "FB";
    if (slotPos === "DM" || slotPos === "CM" || slotPos === "AM")
      return bio === "M" || pos === "DM" || pos === "CM" || pos === "AM" || pos === "WAM" || pos === "WM";
    if (slotPos === "LW" || slotPos === "RW" || slotPos === "ST")
      return bio === "F" || pos === "CF" || pos === "ST" || pos === "WAM" || pos === "WM" || pos === "W";
    return false;
  };

  for (const matcher of [matchesExactSlotAndSide, matchesRoleFamily, matchesBroadSlot]) {
    for (let i = 0; i < coords.length; i++) {
      if (chosenSlots[i]) continue;
      const slotPos = coords[i]!.pos;
      const cand = availablePlayers.find((p) => canPick(p) && matcher(slotPos, p));
      if (cand) {
        chosenSlots[i] = cand;
        usedIds.add(cand.playerId);
        if (!cand.isLocal) foreignCount++;
      }
    }
  }

  // Pass 4: Any remaining available outfield player so all 11 slots are filled
  for (let i = 0; i < coords.length; i++) {
    if (chosenSlots[i]) continue;
    const cand =
      availablePlayers.find((p) => canPick(p) && (i === 0 || (p.primaryPosition !== "GK" && p.bioPosition !== "G"))) ??
      availablePlayers.find((p) => canPick(p));
    if (cand) {
      chosenSlots[i] = cand;
      usedIds.add(cand.playerId);
      if (!cand.isLocal) foreignCount++;
    }
  }

  const chosenXI = chosenSlots.filter((p): p is RawAggregatedPlayer => Boolean(p));

  // Ensure at least 1 Local U-23 starter in the Starting XI (Liga 1 only)
  if (isLiga1) {
    const hasLocalU23 = chosenXI.some((p) => p.isLocal && p.isU23);
    if (!hasLocalU23) {
      const bestU23 = availablePlayers.find(
        (p) => p.isLocal && p.isU23 && p.primaryPosition !== "GK" && !usedIds.has(p.playerId),
      );
      if (bestU23 && chosenXI.length === 11) {
        chosenXI[chosenXI.length - 1] = bestU23;
      }
    }
  }

  const outfieldCandidates = availablePlayers.filter((p) => p.primaryPosition !== "GK" && p.bioPosition !== "G");
  const startingXI = chosenXI.slice(0, 11).map((p, idx) => {
    const slot = coords[idx] ?? { pos: p.primaryPosition, x: 50, y: 50 };
    const doubtfulRule = sideliningRules.find(
      (r) => r.status === "doubtful" && p.playerName.toLowerCase().includes(r.matchName.toLowerCase()),
    );

    // Pick backup player if doubtful
    const fallbackBackup =
      outfieldCandidates.find((c) => !chosenXI.includes(c) && c.bioPosition === p.bioPosition)?.shortName ?? "Pelapis Utama";

    return {
      playerId: p.playerId,
      name: p.playerName,
      shortName: p.shortName,
      position: idx === 0 ? "GK" : slot.pos,
      x: slot.x,
      y: slot.y,
      isU23: p.isU23,
      isLocal: p.isLocal,
      minutesLast5: Math.min(450, p.minutesPlayed),
      ratingLast5: p.avgRating,
      yellowCardsSeason: p.yellowCards,
      status: doubtfulRule ? ("doubtful" as const) : ("starter" as const),
      doubtfulReason: doubtfulRule?.reason,
      backupPlayerName: doubtfulRule ? doubtfulRule.backup || fallbackBackup : undefined,
      citationDocId: doubtfulRule?.docId,
    };
  });

  // Compute recent 5 match form W/D/L
  const recentMatches = await queryReadOnly(
    `
    SELECT
      m.home_team_id,
      m.away_team_id,
      m.home_score,
      m.away_score
    FROM sofascore.fact_match m
    WHERE m.tournament_id = $1
      AND m.season_id = $2
      AND (m.home_team_id = $3 OR m.away_team_id = $3)
      AND m.home_score IS NOT NULL
    ORDER BY m.match_datetime DESC
    LIMIT 5;
    `,
    [tournamentId, effectiveSeasonId, teamId],
  );

  const formChars = recentMatches.map((m) => {
    const isHome = Number(m.home_team_id) === teamId;
    const myScore = Number(isHome ? m.home_score : m.away_score);
    const oppScore = Number(isHome ? m.away_score : m.home_score);
    return myScore > oppScore ? "W" : myScore === oppScore ? "D" : "L";
  });

  const u23Count = startingXI.filter((p) => p.isLocal && p.isU23).length;
  const foreignStarters = startingXI.filter((p) => !p.isLocal).length;
  const avgPadj =
    chosenXI.length > 0
      ? num(chosenXI.reduce((acc, p) => acc + p.padjTotalDefense, 0) / chosenXI.length)
      : 11.5;

  const totalTouches = Math.max(1, Number(tr?.total_touches ?? 470));
  const att3rdPct = num((Number(tr?.att_3rd_touches ?? 125) / totalTouches) * 100, 1);

  return {
    teamId,
    teamName,
    teamColor,
    predictedFormation,
    recentForm: formChars.length > 0 ? formChars.join("-") : "W-D-W-W-L",
    stats: {
      goalsPerMatch: num(tr?.goals_per_match ?? 1.65),
      openPlayXgPerMatch: num(tr?.open_play_xg ?? 1.12),
      setPieceXgPerMatch: num(tr?.set_piece_xg ?? 0.38),
      nonPenXgPerMatch: num(tr?.non_pen_xg ?? 1.5),
      possessionPct: num(tr?.possession_pct ?? 52, 1),
      att3rdTouchSharePct: att3rdPct,
      padjDefensiveActions: avgPadj,
    },
    quotaCheck: isLiga1
      ? {
          u23StartersCount: u23Count,
          foreignStartersCount: foreignStarters,
          compliesWithLiga1Rules: u23Count >= 1 && foreignStarters <= 6,
          ruleCitationDocId: "reg-liga1-u23-2627",
        }
      : undefined,
    startingXI,
    sidelined: sidelinedList,
  };
}

/**
 * Tool 3: Pre-Match Tactical Analysis & Starting XI Prediction
 * Automatically resolves upcoming opponent & kickoff time from `sofascore.fact_upcoming_match` when available!
 */
export async function getPrematchContext(input: {
  homeTeam: string;
  awayTeam?: string;
  league?: string;
  season?: string;
}): Promise<{
  prematchCard: PrematchLineupCardData;
  upcomingFixture?: {
    matchId: number;
    round: number;
    kickoffWib: string;
    tournamentName: string;
  };
  homeSquadRoster: string[];
  awaySquadRoster: string[];
  relevantNewsAndRules: Array<{ docId: string; title: string; category: string; content: string; sourceUrl: string }>;
}> {
  let resolvedHome = input.homeTeam;
  let resolvedAway = input.awayTeam || "";
  let resolvedLeagueInput: string | number | undefined = input.league;
  let fixtureMeta: { matchId: number; round: number; kickoffWib: string } | undefined;

  // Check `sofascore.fact_upcoming_match` to auto-resolve next opponent (if only 1 club passed) or enrich kickoff date/round
  try {
    if (!resolvedAway.trim()) {
      const nextRows = await queryReadOnly(
        `
        SELECT
          match_id,
          tournament_id,
          round,
          home_team_name,
          away_team_name,
          TO_CHAR(match_datetime, 'DD Mon YYYY • HH24:MI') || ' WIB' AS kickoff_wib
        FROM sofascore.fact_upcoming_match
        WHERE COALESCE(status_type, 'notstarted') = 'notstarted'
          AND match_datetime >= (NOW() AT TIME ZONE 'Asia/Jakarta') - INTERVAL '4 hours'
          AND (LOWER(home_team_name) LIKE $1 OR LOWER(away_team_name) LIKE $1)
        ORDER BY match_datetime ASC
        LIMIT 1;
        `,
        [`%${resolvedHome.toLowerCase().trim()}%`],
      );
      if (nextRows[0]) {
        resolvedHome = String(nextRows[0].home_team_name);
        resolvedAway = String(nextRows[0].away_team_name);
        if (!resolvedLeagueInput) resolvedLeagueInput = Number(nextRows[0].tournament_id);
        fixtureMeta = {
          matchId: Number(nextRows[0].match_id),
          round: Number(nextRows[0].round ?? 1),
          kickoffWib: String(nextRows[0].kickoff_wib),
        };
      }
    } else {
      const pairRows = await queryReadOnly(
        `
        SELECT
          match_id,
          tournament_id,
          round,
          home_team_name,
          away_team_name,
          TO_CHAR(match_datetime, 'DD Mon YYYY • HH24:MI') || ' WIB' AS kickoff_wib
        FROM sofascore.fact_upcoming_match
        WHERE COALESCE(status_type, 'notstarted') = 'notstarted'
          AND match_datetime >= (NOW() AT TIME ZONE 'Asia/Jakarta') - INTERVAL '4 hours'
          AND (
            (LOWER(home_team_name) LIKE $1 AND LOWER(away_team_name) LIKE $2)
            OR (LOWER(home_team_name) LIKE $2 AND LOWER(away_team_name) LIKE $1)
          )
        ORDER BY match_datetime ASC
        LIMIT 1;
        `,
        [`%${resolvedHome.toLowerCase().trim()}%`, `%${resolvedAway.toLowerCase().trim()}%`],
      );
      if (pairRows[0]) {
        resolvedHome = String(pairRows[0].home_team_name);
        resolvedAway = String(pairRows[0].away_team_name);
        if (!resolvedLeagueInput) resolvedLeagueInput = Number(pairRows[0].tournament_id);
        fixtureMeta = {
          matchId: Number(pairRows[0].match_id),
          round: Number(pairRows[0].round ?? 1),
          kickoffWib: String(pairRows[0].kickoff_wib),
        };
      }
    }
  } catch {
    // ignore if table unavailable
  }

  if (!resolvedAway.trim()) {
    resolvedAway = "Persija Jakarta";
  }

  const { tournamentId, tournamentName, seasonId, seasonKey } = resolveLeagueAndSeason(
    resolvedLeagueInput,
    input.season ?? "26/27",
  );
  const cohort = await fetchSeasonPlayerCohort(seasonKey, tournamentId);

  const isLiga1 = tournamentId === LIGA1_TOURNAMENT_ID;
  const [homeBlock, awayBlock, homeNews, awayNews, regDocs] = await Promise.all([
    buildTeamPrematchBlock(resolvedHome, seasonKey, seasonId, cohort, tournamentId),
    buildTeamPrematchBlock(resolvedAway, seasonKey, seasonId, cohort, tournamentId),
    isLiga1
      ? searchRagDocuments({ query: `${resolvedHome} update skuad cedera starter`, club: resolvedHome, limit: 2 })
      : Promise.resolve([]),
    isLiga1
      ? searchRagDocuments({ query: `${resolvedAway} update skuad cedera starter`, club: resolvedAway, limit: 2 })
      : Promise.resolve([]),
    isLiga1
      ? searchRagDocuments({ query: "regulasi starter U-23 kuota pemain asing akumulasi kartu", category: "regulation", limit: 3 })
      : Promise.resolve([]),
  ]);

  const combinedDocs = [...homeNews, ...awayNews, ...regDocs];
  const uniqueDocs = Array.from(new Map(combinedDocs.map((d) => [d.docId, d])).values());

  const keyMatchupNotes = [
    `${homeBlock.teamName} (${homeBlock.predictedFormation}, Form: ${homeBlock.recentForm}) averages ${homeBlock.stats.nonPenXgPerMatch} Non-Pen xG/match (${homeBlock.stats.openPlayXgPerMatch} Open-Play + ${homeBlock.stats.setPieceXgPerMatch} Set-Piece) vs ${awayBlock.teamName} (${awayBlock.predictedFormation}, Form: ${awayBlock.recentForm}) at ${awayBlock.stats.nonPenXgPerMatch} Non-Pen xG/match.`,
    isLiga1 && homeBlock.quotaCheck && awayBlock.quotaCheck
      ? `Liga 1 Quota Verification [reg-liga1-u23-2627, reg-liga1-foreign-quota-2627]: ${homeBlock.teamName} starts ${homeBlock.quotaCheck.u23StartersCount} Local U-23 and ${homeBlock.quotaCheck.foreignStartersCount}/6 Foreign players; ${awayBlock.teamName} starts ${awayBlock.quotaCheck.u23StartersCount} Local U-23 and ${awayBlock.quotaCheck.foreignStartersCount}/6 Foreign players.`
      : `${tournamentName} Matchweek Context: ${fixtureMeta ? `Round ${fixtureMeta.round} (${fixtureMeta.kickoffWib})` : `Season ${seasonKey}`}.`,
  ];

  const matchLabel = fixtureMeta
    ? `${homeBlock.teamName} vs ${awayBlock.teamName} — Pekan ${fixtureMeta.round} (${fixtureMeta.kickoffWib})`
    : `${homeBlock.teamName} vs ${awayBlock.teamName} — ${tournamentName} ${seasonKey}`;

  const prematchCard: PrematchLineupCardData = {
    cardType: "prematch_lineup",
    season: seasonKey,
    matchLabel,
    homeTeam: homeBlock,
    awayTeam: awayBlock,
    keyMatchupNotes,
  };

  const activeRosterFor = (tid: number, tname: string) =>
    cohort
      .filter(
        (p) =>
          (p.teamId === tid || p.teamName.toLowerCase() === tname.toLowerCase()) &&
          (!p.lastTeamId || tid <= 0 || p.lastTeamId === tid),
      )
      .sort((a, b) => b.minutesPlayed - a.minutesPlayed)
      .map((p) => `${p.playerName} (${p.primaryPosition}${p.primarySide && p.primarySide !== "C" ? "-" + p.primarySide : ""}, ${p.minutesPlayed}m)`);

  return {
    prematchCard,
    upcomingFixture: fixtureMeta ? { ...fixtureMeta, tournamentName } : undefined,
    homeSquadRoster: activeRosterFor(homeBlock.teamId, homeBlock.teamName),
    awaySquadRoster: activeRosterFor(awayBlock.teamId, awayBlock.teamName),
    relevantNewsAndRules: uniqueDocs.map((d) => ({
      docId: d.docId,
      title: d.title,
      category: d.category,
      content: d.content,
      sourceUrl: d.sourceUrl,
    })),
  };
}

/**
 * Compute exact current league standings table directly from `sofascore.fact_match`.
 */
export async function getLeagueStandings(leagueInput?: string | number, seasonInput?: string | number) {
  const { tournamentId, tournamentName, seasonId, seasonKey } = resolveLeagueAndSeason(
    leagueInput ?? 1015,
    seasonInput ?? "26/27",
  );

  const rows = await queryReadOnly(
    `
    WITH played_matches AS (
      SELECT m.home_team_id AS team_id, m.home_score::int AS gf, m.away_score::int AS ga
      FROM sofascore.fact_match m
      WHERE m.tournament_id = $1 AND m.season_id = $2 AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
      UNION ALL
      SELECT m.away_team_id AS team_id, m.away_score::int AS gf, m.home_score::int AS ga
      FROM sofascore.fact_match m
      WHERE m.tournament_id = $1 AND m.season_id = $2 AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
    )
    SELECT
      t.team_id,
      t.team_name,
      COUNT(*)::int AS played,
      SUM(CASE WHEN pm.gf > pm.ga THEN 1 ELSE 0 END)::int AS won,
      SUM(CASE WHEN pm.gf = pm.ga THEN 1 ELSE 0 END)::int AS drawn,
      SUM(CASE WHEN pm.gf < pm.ga THEN 1 ELSE 0 END)::int AS lost,
      SUM(pm.gf)::int AS gf,
      SUM(pm.ga)::int AS ga,
      SUM(pm.gf - pm.ga)::int AS gd,
      SUM(CASE WHEN pm.gf > pm.ga THEN 3 WHEN pm.gf = pm.ga THEN 1 ELSE 0 END)::int AS pts
    FROM played_matches pm
    JOIN sofascore.dim_team t ON t.team_id = pm.team_id
    GROUP BY t.team_id, t.team_name
    ORDER BY pts DESC, gd DESC, gf DESC, t.team_name ASC;
    `,
    [tournamentId, seasonId],
  );

  const teamCount = rows.length;
  const totalSeasonMatchesPerTeam = teamCount > 1 ? (teamCount - 1) * 2 : 34;

  return {
    leagueName: tournamentName,
    tournamentId,
    season: seasonKey,
    teamCount,
    totalSeasonMatchesPerTeam,
    standings: rows.map((r, idx) => {
      const played = Number(r.played ?? 0);
      return {
        rank: idx + 1,
        teamId: Number(r.team_id),
        teamName: String(r.team_name),
        played,
        remainingMatches: Math.max(0, totalSeasonMatchesPerTeam - played),
        won: Number(r.won ?? 0),
        drawn: Number(r.drawn ?? 0),
        lost: Number(r.lost ?? 0),
        gf: Number(r.gf ?? 0),
        ga: Number(r.ga ?? 0),
        gd: Number(r.gd ?? 0),
        pts: Number(r.pts ?? 0),
      };
    }),
  };
}

/**
 * Query upcoming matches from `sofascore.fact_upcoming_match` across all 7 active leagues or for a specific club.
 */
export async function getUpcomingFixtures(options?: {
  league?: string | number;
  teamName?: string;
  limit?: number;
}) {
  const limit = Math.min(30, Math.max(1, options?.limit ?? 8));
  const resolved = options?.league ? resolveLeagueAndSeason(options.league, "26/27") : undefined;

  const whereParts = [
    "COALESCE(u.status_type, 'notstarted') = 'notstarted'",
    "u.match_datetime >= (NOW() AT TIME ZONE 'Asia/Jakarta') - INTERVAL '4 hours'",
  ];
  const params: any[] = [];

  if (resolved && !options?.teamName) {
    params.push(resolved.tournamentId);
    whereParts.push(`u.tournament_id = $${params.length}`);
  } else if (options?.league && options?.teamName) {
    params.push(resolved!.tournamentId);
    whereParts.push(`u.tournament_id = $${params.length}`);
  }

  if (options?.teamName && options.teamName.trim()) {
    params.push(`%${options.teamName.toLowerCase().trim()}%`);
    whereParts.push(
      `(LOWER(u.home_team_name) LIKE $${params.length} OR LOWER(u.away_team_name) LIKE $${params.length})`,
    );
  }

  params.push(limit);
  const rows = await queryReadOnly(
    `
    SELECT
      u.match_id,
      u.tournament_id,
      u.season_id,
      u.round,
      u.home_team_id,
      u.home_team_name,
      u.away_team_id,
      u.away_team_name,
      u.status_type,
      TO_CHAR(u.match_datetime, 'DD Mon') || ' • ' || TO_CHAR(u.match_datetime, 'HH24:MI') || ' WIB' AS wib_short,
      TO_CHAR(u.match_datetime, 'YYYY-MM-DD HH24:MI') || ' WIB' AS kickoff_wib
    FROM sofascore.fact_upcoming_match u
    WHERE ${whereParts.join(" AND ")}
    ORDER BY u.match_datetime ASC
    LIMIT $${params.length};
    `,
    params,
  );

  return rows.map((r) => {
    const tInfo = resolveLeagueAndSeason(Number(r.tournament_id), "26/27");
    return {
      matchId: Number(r.match_id),
      tournamentId: Number(r.tournament_id),
      leagueName: tInfo.tournamentName,
      round: Number(r.round ?? 1),
      homeTeam: String(r.home_team_name),
      awayTeam: String(r.away_team_name),
      kickoffWib: String(r.kickoff_wib),
      scoreLabel: String(r.wib_short || "UPCOMING"),
    };
  });
}

/**
 * Fetch featured fixtures for the Home screen Matchweek Slate (`/`)
 */
export async function getFeaturedLiga1Fixtures(limit = 6, leagueInput?: string | number) {
  const targetLeague = leagueInput ?? LIGA1_TOURNAMENT_ID;
  try {
    const upcoming = await getUpcomingFixtures({ league: targetLeague, limit });
    if (upcoming.length > 0) {
      return upcoming;
    }
  } catch {
    // Fallback to fact_match below if fact_upcoming_match unavailable
  }

  // 2. Secondary fallback: recent completed matches in `sofascore.fact_match`
  try {
    const rows = await queryReadOnly(
      `
      SELECT
        m.match_id,
        m.match_datetime,
        m.round,
        ht.team_name AS home_team,
        at.team_name AS away_team,
        m.home_score,
        m.away_score
      FROM sofascore.fact_match m
      JOIN sofascore.dim_team ht ON ht.team_id = m.home_team_id
      JOIN sofascore.dim_team at ON at.team_id = m.away_team_id
      WHERE m.tournament_id = $1
        AND m.season_id IN (100394, 78590)
        AND m.home_score IS NOT NULL
      ORDER BY m.match_datetime DESC
      LIMIT $2;
      `,
      [LIGA1_TOURNAMENT_ID, limit],
    );

    if (rows.length > 0) {
      return rows.map((r) => ({
        matchId: Number(r.match_id),
        homeTeam: String(r.home_team),
        awayTeam: String(r.away_team),
        round: Number(r.round ?? 1),
        scoreLabel: `${r.home_score} - ${r.away_score}`,
      }));
    }
  } catch {
    // Fallback static fixtures if offline
  }

  return [
    { matchId: 1, homeTeam: "Persib Bandung", awayTeam: "Persija Jakarta", round: 12, scoreLabel: "Upcoming" },
    { matchId: 2, homeTeam: "Persebaya Surabaya", awayTeam: "Borneo FC", round: 12, scoreLabel: "Upcoming" },
    { matchId: 3, homeTeam: "Bali United", awayTeam: "PSM Makassar", round: 12, scoreLabel: "Upcoming" },
    { matchId: 4, homeTeam: "Dewa United", awayTeam: "Persis Solo", round: 12, scoreLabel: "Upcoming" },
  ];
}
