# ADR 0024: Side-Aware Pre-Match XI (`CF`/`WAM`/`FB` L-R), Active Roster Guard & 2D Pitch Mirroring

- **Status**: Accepted
- **Date**: 2026-12-07

## Context

Inspection of `chat-9eovu0r2` (`Tottenham Hotspur vs Arsenal`) revealed four lineup prediction & visualization bugs:
1. **Ex-Players in Backups (e.g. Kolo Muani at Spurs)**: Web search returned older previews from `25/26` before Kolo Muani left (`dim_player.last_team_id = 2687`), and `get_prematch_context` did not expose the current active roster for LLM cross-checking.
2. **Strikers Placed on Wings (`Viktor Gyökeres` / `Dominic Solanke` at `RW`) & Low-Minute GKs (`Kepa` over `David Raya`)**:
   - Our LightGBM pipeline encodes center-forwards as `CF` and wide attackers as `WAM`/`WM`, whereas `matchesExactSlot` checked `ST` and `W`.
   - `SELECT payload FROM halfspace.agg_player_season_v2` had no `ORDER BY`, returning rows in primary-key (`player_id ASC`) order instead of `minutesPlayed DESC`.
3. **Left-Back Placed at Right-Back (`Andy Robertson` at `RB`, `Ben White` at `LB`)**: `fetchSeasonPlayerCohort` did not aggregate `side` / `estimated_side` (`L` | `R` | `C`) from `fact_player_x_match_stats`, so `FB`s were assigned blindly to `LB` then `RB`.
4. **Away Pitch Not Vertically Mirrored**: `PrematchLineupCard` inverted `x` (`100 - p.x`) for `awayTeam` without inverting `y` (`100 - p.y`), keeping `RW`/`RB` at the bottom even when attacking Right-to-Left.

## Decision

1. **Aggregate `primarySide` (`L`/`R`/`C`), `lastTeamId`, and Enforce `minutesPlayed DESC` Sort on Cache Hits** in `fetchSeasonPlayerCohort`.
2. **4-Pass Position + Side Slot Matcher (`CF`, `WAM`/`WM`, `FB` + `L`/`R`) & `lastTeamId` Roster Filter** in `buildTeamPrematchBlock`, plus expose `homeSquadRoster` / `awaySquadRoster` in `getPrematchContext`.
3. **Recency Filter (`days: 14, topic: "news"`) on `search_live_football_web` + Roster Cross-Check Instruction** in `instructions.ts`.
4. **Full 2D Pitch Mirror (`leftPct = 100 - p.x`, `topPct = 100 - p.y`)** for `isAway` in `PrematchLineupCard`.
