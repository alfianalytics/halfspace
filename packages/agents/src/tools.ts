import { createTool } from "@anvia/core";
import {
  buildRadarComparison,
  executeSelfHealingReadOnlySql,
  getLeagueStandings,
  getPlayerReportData,
  getPrematchContext,
  getSofascoreSchemaDictionary,
  getTeamStyleProfile,
  getUpcomingFixtures,
  loadUserMemoryFacts,
  saveUserMemoryFact,
  scoutLiga1Players,
  searchRagDocuments,
  upsertRagDocuments,
} from "@halfspace/db";
import { tavily } from "@tavily/core";
import { z } from "zod";
import "dotenv/config";
import { runPythonAnalyticsSandbox } from "./sandbox.js";
import { validateVisualCardPayload } from "./workflow-news-sync.js";

/**
 * Ensures every tool result is a strict JSON value (no `undefined`, `Date`, `BigInt`, or non-plain objects),
 * which `@anvia/core` strictly requires for tool outputs.
 */
function toStrictJson<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? Number(v) : v)),
  ) as T;
}

/**
 * 1. RAG Search Tool: News, Liga 1 Regulations, and Tactical Methodology
 */
export const searchLiga1KnowledgeRagTool = createTool({
  name: "search_liga1_knowledge_rag",
  description:
    "Search the Halfspace Hybrid RAG knowledge base for Indonesia Super League (Liga 1) matchweek news (player injuries, 50/50 doubtful fitness updates, yellow/red card suspensions, Timnas call-ups, coach press conferences), official PSSI/LIB competition regulations (U-23 mandatory starter rule, 6-on-pitch foreign player quota), and methodology rules (PAdj defense, progressive pass proxies). Always cite the returned `docId` in brackets like `[docId]`.",
  inputSchema: z.object({
    query: z.string().describe("Search query, e.g. 'Persib Bandung cedera doubtful', 'regulasi U-23 starter', 'progressive pass proxy'"),
    category: z
      .enum(["all", "news", "regulation", "methodology", "tactical_profile"])
      .optional()
      .describe("Filter by document category"),
    club: z.string().optional().describe("Optional club name filter"),
  }),
  execute: async ({ query, category, club }) => {
    const docs = await searchRagDocuments({ query, category: category ?? "all", club, limit: 5 });
    return toStrictJson({
      retrievedCount: docs.length,
      documents: docs.map((d) => ({
        docId: d.docId,
        citationTag: `[${d.docId}]`,
        title: d.title,
        category: d.category,
        club: d.club ?? null,
        publishedDate: d.publishedDate,
        sourceUrl: d.sourceUrl,
        content: d.content,
      })),
    });
  },
});

/**
 * 2. Player Scouting & Peer Comparison Tool (PostgreSQL + PeerComparisonCard Visual Payload)
 */
export const scoutPlayersTool = createTool({
  name: "scout_players",
  description:
    "Scout and rank players from PostgreSQL across Indonesia Super League (Liga 1) OR Top European Leagues (Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UEFA Champions League, Championship) by position (CM, DM, AM, CB, FB, W, ST, GK), season (24/25, 25/26, 26/27), ageGroup (U23, Senior, All), nationality (Local, Foreign, All), club, and styleFocus. Also returns a validated `comparisonCard` visual payload for rendering the Peer Comparison Chart.",
  inputSchema: z.object({
    league: z
      .string()
      .optional()
      .describe("League name: 'Liga 1' (default), 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UCL'"),
    position: z.string().optional().describe("Target position: CM, DM, AM, CB, FB, W, ST, GK"),
    season: z.string().optional().describe("Season: 26/27 (default), 25/26, or 24/25"),
    ageGroup: z.enum(["U23", "Senior", "All"]).optional().describe("U23 (<=23), Senior (>23), or All"),
    nationality: z.enum(["Local", "Foreign", "All"]).optional().describe("Local (IDN) or Foreign"),
    club: z.string().optional().describe("Optional club filter"),
    minMinutes: z.number().optional().describe("Minimum minutes threshold (default 450, or 180 in ongoing 26/27)"),
    styleFocus: z
      .enum(["progression", "defense_padj", "attacking_xg", "creative_keypass", "balanced"])
      .optional(),
    limit: z.number().optional().describe("Number of players to return (default 8, or 2 for head-to-head)"),
  }),
  execute: async (args) => {
    const result = await scoutLiga1Players(args);
    const validatedCard = validateVisualCardPayload("peer_comparison", result.comparisonCard);
    return toStrictJson({
      ...result,
      visualCard: validatedCard,
    });
  },
});

/**
 * 3. Pre-Match Analysis & Starting XI Prediction Tool (PostgreSQL + fact_upcoming_match + RAG News/Rules)
 */
export const getPrematchContextTool = createTool({
  name: "get_prematch_context",
  description:
    "Run a complete Pre-Match Tactical Analysis & Starting XI Prediction. Combines PostgreSQL recent form, formations, xG splits, and card counts with Hybrid RAG injury/suspension news (Confirmed Out vs 50/50 Doubtful with named backups) and U-23 & Foreign player quota verification. If `awayTeam` is omitted (e.g. user asks 'Analisis next match Persib'), it automatically looks up the next scheduled opponent & WIB kickoff time in `sofascore.fact_upcoming_match`! Returns a validated `visualCard` (`prematch_lineup`).",
  inputSchema: z.object({
    homeTeam: z.string().describe("Club name (or home club), e.g. Persib Bandung, Persija Jakarta, Arsenal"),
    awayTeam: z
      .string()
      .optional()
      .describe("Optional away club name. Omit to automatically resolve `homeTeam`'s next opponent from `sofascore.fact_upcoming_match`."),
    league: z
      .string()
      .optional()
      .describe("Optional league: 'Liga 1', 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UCL'"),
    season: z.string().optional().describe("Season: 26/27 (default) or 25/26"),
  }),
  execute: async (args) => {
    const result = await getPrematchContext(args);
    const validatedCard = validateVisualCardPayload("prematch_lineup", result.prematchCard);
    return toStrictJson({
      upcomingFixture: result.upcomingFixture ?? null,
      visualCard: validatedCard,
      relevantNewsAndRules: result.relevantNewsAndRules,
    });
  },
});

/**
 * 3b. Upcoming Matchweek Fixtures Tool (`sofascore.fact_upcoming_match`)
 */
export const getUpcomingFixturesTool = createTool({
  name: "get_upcoming_fixtures",
  description:
    "Fetch upcoming scheduled football matches (round, home/away clubs, and exact WIB kickoff time) from `sofascore.fact_upcoming_match` across Liga 1, Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, and UEFA Champions League, or for a specific club (e.g. 'Persib lawan siapa next match?', 'Jadwal Liga 1 minggu ini').",
  inputSchema: z.object({
    league: z
      .string()
      .optional()
      .describe("League name: 'Liga 1', 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UCL'"),
    teamName: z.string().optional().describe("Optional club name filter, e.g. 'Persib Bandung', 'Persija', 'Arsenal'"),
    limit: z.number().optional().describe("Number of upcoming fixtures to return (default 8)"),
  }),
  execute: async (args) => {
    const fixtures = await getUpcomingFixtures({
      league: args.league ?? (args.teamName ? undefined : "Liga 1"),
      teamName: args.teamName,
      limit: args.limit ?? 8,
    });
    return toStrictJson({
      count: fixtures.length,
      fixtures,
    });
  },
});

/**
 * 4. Player Scouting & Two-Season Evolution Visual Report Tool (PostgreSQL + PlayerScoutingCard Visual Payload)
 */
export const getPlayerReportDataTool = createTool({
  name: "get_player_report_data",
  description:
    "Generate a detailed single-season or two-season evolution (e.g. 25/26 vs 26/27) scouting report and percentile visual card for a specific player across Liga 1 or Top European Leagues (Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UCL). Automatically applies the >=180 mins Early Season Sample rule for ongoing season 26/27 and returns a validated `visualCard` (`player_scouting`).",
  inputSchema: z.object({
    playerName: z.string().describe("Player name, e.g. Mariano Peralta, Marc Klok, Rizky Ridho, Bukayo Saka, Lamine Yamal"),
    league: z
      .string()
      .optional()
      .describe("League name: 'Liga 1' (default), 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UCL'"),
    seasonA: z.string().optional().describe("Current/target season, default 26/27"),
    seasonB: z.string().optional().describe("Comparison season for 2-season evolution, default 25/26"),
    chartStyle: z
      .enum(["bars", "pizza"])
      .optional()
      .describe("Visual style: 'bars' (default) or 'pizza' (polar percentile pizza chart)"),
  }),
  execute: async (args) => {
    const result = await getPlayerReportData(args);
    if (!result.found || !result.card) {
      return toStrictJson(result);
    }
    const validatedCard = validateVisualCardPayload("player_scouting", {
      ...result.card,
      chartStyle: args.chartStyle ?? "bars",
    });
    return toStrictJson({
      found: true,
      visualCard: validatedCard,
    });
  },
});

/**
 * 5. Guarded Read-Only SQL Tool for Ad-Hoc Follow-up Questions
 */
/**
 * 5. Self-Healing Guarded Read-Only SQL Tool + Schema Introspection Tool
 */
export const describeSofascoreSchemaTool = createTool({
  name: "describe_sofascore_schema",
  description:
    "Inspect exact column names, data types, and verified JOIN patterns for `sofascore.*` PostgreSQL tables before writing a custom SQL query.",
  inputSchema: z.object({
    tableName: z
      .string()
      .optional()
      .describe("Optional table name filter, e.g. 'fact_incidents', 'fact_match', 'fact_upcoming_match'"),
  }),
  execute: async ({ tableName }) => {
    const dict = await getSofascoreSchemaDictionary(tableName);
    return toStrictJson(dict);
  },
});

export const queryLiga1ReadonlySqlTool = createTool({
  name: "query_liga1_readonly_sql",
  description:
    "Self-healing read-only SELECT query tool against the PostgreSQL `sofascore` schema for unique ad-hoc follow-up questions. Restricted to SELECT-only with 8000ms timeout and LIMIT 50. If a column/table name is wrong, it automatically returns `schemaHint` with exact column names so you can fix it immediately. Do NOT select `detail` JSON blobs from `fact_incidents`.",
  inputSchema: z.object({
    sqlQuery: z.string().describe("Read-only SELECT query against sofascore.*"),
  }),
  execute: async ({ sqlQuery }) => {
    const result = await executeSelfHealingReadOnlySql(sqlQuery, 8000);
    return toStrictJson(result);
  },
});

/**
 * 6. Live Web Search Fallback Tool (External Web Context / Tavily)
 */
export const searchLiveWebNewsTool = createTool({
  name: "search_live_football_web",
  description:
    "Search live football news on the web (via Tavily) across BOTH Indonesian Liga 1 AND European top leagues (Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UCL) for breaking matchday team news, injuries, suspensions, predicted lineups, or transfers. Results are automatically saved into PostgreSQL RAG.",
  inputSchema: z.object({
    query: z
      .string()
      .describe(
        "Web search query, e.g. 'Liverpool vs Chelsea team news injuries predicted lineup' or 'kondisi cedera pemain Persib terbaru'",
      ),
    club: z.string().optional().describe("Optional club name tag for RAG storage, e.g. 'Liverpool', 'Chelsea', 'Persib'"),
  }),
  execute: async ({ query, club }) => {
    if (!process.env.TAVILY_API_KEY) {
      return { results: [], note: "TAVILY_API_KEY not configured; rely on search_liga1_knowledge_rag." };
    }
    try {
      const tvly = tavily({ apiKey: process.env.TAVILY_API_KEY });
      const res = await tvly
        .search(query, { maxResults: 4, topic: "news", days: 14 })
        .catch(() => tvly.search(query, { maxResults: 4 }));
      const today = new Date().toISOString().split("T")[0] || "2026-12-05";
      const mapped = (res.results ?? []).map((r, idx) => {
        const slug = String(r.title || query)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 36);
        return {
          docId: `web-live-${today}-${slug || idx}`,
          title: r.title,
          url: r.url,
          content: r.content,
        };
      });

      // Persist fetched live news into halfspace.rag_documents so it appears in RAG News List & future lookups
      if (mapped.length > 0) {
        await upsertRagDocuments(
          mapped.map((m) => ({
            docId: m.docId,
            title: m.title,
            category: "news" as const,
            club: club || undefined,
            publishedDate: today,
            sourceUrl: m.url,
            content: m.content.slice(0, 1200),
          })),
          today,
        ).catch(() => {});
      }

      return { results: mapped };
    } catch (err: any) {
      return { results: [], error: err?.message || String(err) };
    }
  },
});

/**
 * 7. Explicit Cross-Session User Memory Tool (`remember_user_fact`)
 */
export const rememberUserFactTool = createTool({
  name: "remember_user_fact",
  description:
    "Save a specific fact, preference, favorite club, target player watchlist, or user instruction into persistent cross-session memory (`halfspace.user_facts`) whenever the user explicitly asks you to remember/save something or shares personal context.",
  inputSchema: z.object({
    key: z.string().describe("Short identifier key, e.g. 'favorite_club', 'watchlist_midfielder', 'user_role'"),
    fact: z.string().describe("The fact or preference to remember across all sessions"),
  }),
  execute: async ({ key, fact }) => {
    const saved = await saveUserMemoryFact(key, fact);
    const allFacts = await loadUserMemoryFacts();
    return toStrictJson({
      saved,
      totalRememberedFacts: allFacts.length,
      allFacts,
    });
  },
});

/**
 * 4b. Team Tactical Style, Strengths/Weaknesses & Key Players Tool (`balbalanalytics` 24-Metric Matrix)
 */
export const getTeamStyleProfileTool = createTool({
  name: "get_team_style_profile",
  description:
    "Analyze a club's complete Playing Style (12 In-Possession & Out-of-Possession style metrics), Performance Strengths & Weaknesses (12 Attack & Defence efficiency metrics across Overall, Home, Away, and Last 6 Matches), Dominant Formations, and Key Players (Top Threats by npxG+Shots & Top Creators by Key Passes+xA). Works across Liga 1 and Top European Leagues. Returns a validated `visualCard` (`team_style_profile`).",
  inputSchema: z.object({
    teamName: z.string().describe("Club name, e.g. Persib Bandung, Borneo FC, Persija Jakarta, Persebaya, Arsenal, Barcelona"),
    league: z
      .string()
      .optional()
      .describe("League name: 'Liga 1' (default), 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UCL'"),
    season: z.string().optional().describe("Season: 26/27 (default), 25/26, or 24/25"),
  }),
  execute: async (args) => {
    const result = await getTeamStyleProfile(args);
    if (!result.found || !result.card) {
      return toStrictJson(result);
    }
    const validatedCard = validateVisualCardPayload("team_style_profile", result.card);
    return toStrictJson({
      found: true,
      visualCard: validatedCard,
    });
  },
});

/**
 * 8. Isolated Python Analytics Sandbox (`run_python_analytics_sandbox`)
 */
export const runPythonAnalyticsSandboxTool = createTool({
  name: "run_python_analytics_sandbox",
  description:
    "Execute isolated Python (`math`, `statistics`, `random`, `numpy`, `json`) simulations and probability calculations—such as Monte Carlo relegation/title odds, Poisson match scoreline probabilities, xG variance simulations, or custom statistical models. Pass fetched PostgreSQL numbers via `data` (accessible as `DATA` in Python) and assign final structured output to `RESULT` (or print to stdout). Network, filesystem, and `.env` secrets are strictly blocked.",
  inputSchema: z.object({
    code: z
      .string()
      .describe(
        "Python code to execute. Use `DATA` for input JSON and assign `RESULT = {...}` for structured output. Allowed imports: math, statistics, random, json, collections, itertools, functools, decimal, numpy.",
      ),
    data: z.unknown().optional().describe("Optional JSON data passed into Python as `DATA`"),
  }),
  execute: async ({ code, data }) => {
    const res = await runPythonAnalyticsSandbox({ code, data, timeoutMs: 10_000 });
    return toStrictJson(res);
  },
});

/**
 * 3c. League Standings Table Tool (`get_league_standings`)
 */
export const getLeagueStandingsTool = createTool({
  name: "get_league_standings",
  description:
    "Compute the exact current league standings table (rank, teamName, played, remainingMatches, won, drawn, lost, gf, ga, gd, pts) directly from `sofascore.fact_match` for any of the 8 supported leagues (Liga 1, Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UCL, Championship). Always use this before running relegation/title Monte Carlo simulations.",
  inputSchema: z.object({
    league: z
      .string()
      .optional()
      .describe("League name: 'Liga 1' (default), 'Premier League', 'LaLiga', 'Serie A', 'Bundesliga', 'Ligue 1', 'UCL'"),
    season: z.string().optional().describe("Season: 26/27 (default), 25/26, or 24/25"),
  }),
  execute: async ({ league, season }) => {
    const res = await getLeagueStandings(league, season);
    return toStrictJson(res);
  },
});

/**
 * 9. Head-to-Head Radar Comparison Tool (`compare_radar`)
 */
export const compareRadarTool = createTool({
  name: "compare_radar",
  description:
    "Generate a Spider/Radar Comparison Visual Card (`radar_comparison`) comparing 2 to 3 players OR 2 to 3 clubs side-by-side on normalized 0-100 league percentiles.",
  inputSchema: z.object({
    entityType: z.enum(["player", "team"]).describe("Compare 'player' or 'team'"),
    names: z.array(z.string()).min(2).max(3).describe("2 or 3 player or club names to compare"),
    league: z.string().optional().describe("League name, e.g. 'Liga 1', 'Premier League', 'LaLiga'"),
    season: z.string().optional().describe("Season: 26/27 (default), 25/26, or 24/25"),
  }),
  execute: async (args) => {
    const card = await buildRadarComparison(args);
    if (!card) return toStrictJson({ found: false, message: "Could not find enough entities to compare." });
    const validatedCard = validateVisualCardPayload("radar_comparison", card);
    return toStrictJson({ found: true, visualCard: validatedCard });
  },
});

/**
 * 10. Dynamic Generative Custom Visual Tool (`render_custom_visual`)
 */
export const renderCustomVisualTool = createTool({
  name: "render_custom_visual",
  description:
    "Render ANY custom HTML/SVG data visualization in the chat UI when the user asks for a chart type not covered by preset templates (e.g., Monte Carlo probability bar chart, 15-minute goal timing distribution, donut chart, slope chart, custom tactical diagram). Use pure self-contained HTML + inline SVG + CSS styled in Editorial Night Desk palette (bg #0F172A, card #0B1120, border #334155, text #F8FAFC, muted #94A3B8, Mint #6EE7B7, Sky #38BDF8, Coral #FF6350, font-family system-ui/monospace). Never fabricate numbers—only visualize ground-truth values from database/sandbox tools.",
  inputSchema: z.object({
    title: z.string().describe("Concise editorial chart title"),
    subtitle: z.string().optional().describe("League, season, or sample size subtitle"),
    html: z
      .string()
      .describe(
        "Self-contained HTML + inline SVG + CSS snippet. Avoid external CDN scripts; use crisp inline <svg> and CSS grid/flex.",
      ),
    heightPx: z.number().optional().describe("Optional initial height in pixels (default 420)"),
  }),
  execute: async ({ title, subtitle, html, heightPx }) => {
    const validatedCard = validateVisualCardPayload("custom_visual_html", {
      cardType: "custom_visual_html",
      title,
      subtitle,
      html,
      heightPx: heightPx ?? 420,
    });
    return toStrictJson({
      rendered: true,
      visualCard: validatedCard,
    });
  },
});

export const HALFSPACE_TOOLS = [
  scoutPlayersTool,
  getPrematchContextTool,
  getUpcomingFixturesTool,
  getLeagueStandingsTool,
  getPlayerReportDataTool,
  getTeamStyleProfileTool,
  compareRadarTool,
  renderCustomVisualTool,
  searchLiga1KnowledgeRagTool,
  describeSofascoreSchemaTool,
  queryLiga1ReadonlySqlTool,
  searchLiveWebNewsTool,
  rememberUserFactTool,
  runPythonAnalyticsSandboxTool,
] as const;
