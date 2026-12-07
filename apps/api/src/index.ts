import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { agentToClientStream, parseClientStreamRequest } from "@anvia/client";
import { createClientStreamResponse } from "@anvia/server";
import {
  DEFAULT_MODEL_ID,
  getRecentTraces,
  MODEL_OPTIONS,
  runHalfspaceAgent,
  runHybridNewsSyncWorkflow,
} from "@halfspace/agents";
import {
  authenticateUser,
  buildRadarComparison,
  buildStudioPlayerCard,
  buildStudioPlayerRanking,
  buildStudioPlayerScatter,
  buildStudioTeamScatter,
  createSessionToken,
  deleteUserByIdOrEmail,
  ensureDemoUser,
  ensureHalfspaceSchema,
  fetchLeagueTeamStyles,
  fetchSeasonPlayerCohort,
  getFeaturedLiga1Fixtures,
  getLastNewsSyncDate,
  getStudioOptions,
  getTeamStyleProfile,
  listRagNewsDocuments,
  listUsers,
  memoryStore,
  SESSION_COOKIE_NAME,
  upsertInvitedUser,
  verifySessionToken,
  type AuthUser,
} from "@halfspace/db";
import { createLiga1McpServer } from "@halfspace/mcp-server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import "dotenv/config";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";

await ensureHalfspaceSchema();
await ensureDemoUser().catch(() => {});
void Promise.all([
  fetchSeasonPlayerCohort("26/27").catch(() => []),
  fetchSeasonPlayerCohort("25/26").catch(() => []),
  fetchLeagueTeamStyles(1015, "26/27").catch(() => []),
  fetchLeagueTeamStyles(1015, "25/26").catch(() => []),
]);

const app = new Hono<{ Variables: { user?: AuthUser } }>();

app.use(
  "*",
  cors({
    origin: (origin) => origin || "*",
    credentials: true,
    exposeHeaders: ["x-anvia-stream-protocol"],
  }),
);

function setAuthCookie(c: any, user: AuthUser) {
  const token = createSessionToken(user);
  const proto = c.req.header("x-forwarded-proto") || "";
  const isHttps = proto.includes("https") || c.req.url.startsWith("https://");
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps,
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
}

// Auth Endpoints (public)
app.get("/api/auth/me", (c) => {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  const user = verifySessionToken(token);
  if (!user) {
    return c.json({
      authenticated: false,
      user: null,
    });
  }
  return c.json({ authenticated: true, user });
});

app.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const email = typeof body?.email === "string" ? body.email : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const user = await authenticateUser(email, password);
  if (!user) {
    return c.json({ error: "Email atau password salah." }, 401);
  }
  setAuthCookie(c, user);
  return c.json({ authenticated: true, user });
});

app.post("/api/auth/register", (c) =>
  c.json({ error: "Pendaftaran publik ditutup (Invite-Only). Hubungi admin." }, 403),
);

app.post("/api/auth/logout", (c) => {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
  return c.json({ ok: true });
});

// Protect all `/api/*` endpoints except `/api/health` and `/api/auth/*`
app.use("/api/*", async (c, next) => {
  const path = c.req.path;
  if (path === "/api/health" || path.startsWith("/api/auth/")) {
    return next();
  }
  const token = getCookie(c, SESSION_COOKIE_NAME);
  const user = verifySessionToken(token);
  if (!user) {
    return c.json({ error: "Unauthorized. Silakan login terlebih dahulu." }, 401);
  }
  c.set("user", user);
  return next();
});

// Admin-Only Invited User Management Endpoints (`/api/admin/users`)
app.get("/api/admin/users", async (c) => {
  if (c.get("user")?.role !== "admin") {
    return c.json({ error: "Forbidden. Admin role required." }, 403);
  }
  const users = await listUsers();
  return c.json({ users });
});

app.post("/api/admin/users", async (c) => {
  if (c.get("user")?.role !== "admin") {
    return c.json({ error: "Forbidden. Admin role required." }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const res = await upsertInvitedUser({
    name: typeof body?.name === "string" ? body.name : "",
    email: typeof body?.email === "string" ? body.email : "",
    password: typeof body?.password === "string" ? body.password : "",
    role: body?.role,
  });
  if (!res.ok) {
    return c.json({ error: res.error }, 400);
  }
  return c.json({ ok: true, user: res.user });
});

app.delete("/api/admin/users/:id", async (c) => {
  const me = c.get("user");
  if (me?.role !== "admin") {
    return c.json({ error: "Forbidden. Admin role required." }, 403);
  }
  const id = c.req.param("id");
  if (id === me.id) {
    return c.json({ error: "Tidak dapat menghapus akun sendiri yang sedang aktif." }, 400);
  }
  const deleted = await deleteUserByIdOrEmail(id);
  return c.json({ ok: deleted });
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, "../../web/dist");
const HAS_WEB_DIST = fs.existsSync(path.join(WEB_DIST_DIR, "index.html"));

// Health & Metadata
const healthPayload = () => ({
  name: "halfspace-api",
  product: "Halfspace — Football Intelligence & Visual Studio",
  status: "ok",
  lastNewsSyncDate: getLastNewsSyncDate() || "2026-11-28",
  mcpEndpoint: "/mcp",
  webBundleServed: HAS_WEB_DIST,
});

app.get("/api/health", (c) => c.json(healthPayload()));
if (!HAS_WEB_DIST) {
  app.get("/", (c) => c.json(healthPayload()));
}

// Available Models
app.get("/api/models", (c) =>
  c.json({
    default: DEFAULT_MODEL_ID,
    models: MODEL_OPTIONS,
  }),
);

// Live Upcoming Fixtures Bar for Home Screen (`/`) — powered by `sofascore.fact_upcoming_match`
app.get("/api/fixtures", async (c) => {
  const league = c.req.query("league") || "Liga 1";
  const limit = c.req.query("limit") ? Number(c.req.query("limit")) : 6;
  const fixtures = await getFeaturedLiga1Fixtures(limit, league);
  return c.json({ fixtures });
});

// ============================================================================
// INTERACTIVE VISUAL STUDIO ENDPOINTS (`/api/studio/*`)
// ============================================================================

app.get("/api/studio/options", async (c) => {
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const data = await getStudioOptions(league, season);
  return c.json(data);
});

app.get("/api/studio/player-card", async (c) => {
  const playerId = c.req.query("playerId") ? Number(c.req.query("playerId")) : undefined;
  const playerName = c.req.query("playerName");
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const compareSeason = c.req.query("compareSeason") || "25/26";
  const positionGroup = c.req.query("positionGroup") || "AUTO";
  const minMinutes = c.req.query("minMinutes") ? Number(c.req.query("minMinutes")) : undefined;
  const metricsParam = c.req.query("metrics");
  const metricKeys = metricsParam ? metricsParam.split(",").filter(Boolean) : undefined;

  const card = await buildStudioPlayerCard({
    playerId,
    playerName,
    league,
    season,
    compareSeason,
    positionGroup,
    minMinutes,
    metricKeys,
  });
  if (!card) return c.json({ error: "Player not found for selected filters" }, 404);
  return c.json({ card });
});

app.get("/api/studio/player-scatter", async (c) => {
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const xMetric = c.req.query("xMetric") || "accurateLongBallsPer90";
  const yMetric = c.req.query("yMetric") || "padjInterceptions";
  const positionGroup = c.req.query("positionGroup") || "CM";
  const ageGroup = (c.req.query("ageGroup") as "All" | "U23" | "Senior") || "All";
  const nationality = (c.req.query("nationality") as "All" | "Local" | "Foreign") || "All";
  const minMinutes = c.req.query("minMinutes") ? Number(c.req.query("minMinutes")) : undefined;
  const focalPlayerId = c.req.query("focalPlayerId") ? Number(c.req.query("focalPlayerId")) : undefined;
  const limit = c.req.query("limit") ? Number(c.req.query("limit")) : 24;

  const card = await buildStudioPlayerScatter({
    league,
    season,
    xMetric,
    yMetric,
    positionGroup,
    ageGroup,
    nationality,
    minMinutes,
    focalPlayerId,
    limit,
  });
  return c.json({ card });
});

app.get("/api/studio/player-ranking", async (c) => {
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const metricKey = c.req.query("metricKey") || "nonPenXgPer90";
  const positionGroup = c.req.query("positionGroup") || "ALL";
  const ageGroup = (c.req.query("ageGroup") as "All" | "U23" | "Senior") || "All";
  const nationality = (c.req.query("nationality") as "All" | "Local" | "Foreign") || "All";
  const minMinutes = c.req.query("minMinutes") ? Number(c.req.query("minMinutes")) : undefined;
  const limit = c.req.query("limit") ? Number(c.req.query("limit")) : 15;
  const ascending = c.req.query("ascending") === "true";

  const card = await buildStudioPlayerRanking({
    league,
    season,
    metricKey,
    positionGroup,
    ageGroup,
    nationality,
    minMinutes,
    limit,
    ascending,
  });
  return c.json({ card });
});

app.get("/api/studio/team-style", async (c) => {
  const teamName = c.req.query("teamName") || "Persib Bandung";
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const res = await getTeamStyleProfile({ teamName, league, season });
  if (!res.found || !res.card) {
    return c.json({ error: res.message || "Team not found" }, 404);
  }
  return c.json({ card: res.card });
});

app.get("/api/studio/team-scatter", async (c) => {
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const xMetricId = c.req.query("xMetricId") || "possession";
  const yMetricId = c.req.query("yMetricId") || "open_play_attack";
  const situation = (c.req.query("situation") as "All" | "Home" | "Away" | "Last 6") || "All";
  const focalTeamId = c.req.query("focalTeamId") ? Number(c.req.query("focalTeamId")) : undefined;

  const card = await buildStudioTeamScatter({
    league,
    season,
    xMetricId,
    yMetricId,
    situation,
    focalTeamId,
  });
  return c.json({ card });
});

app.get("/api/studio/radar", async (c) => {
  const entityType = (c.req.query("entityType") as "player" | "team") || "player";
  const league = c.req.query("league") || "Liga 1";
  const season = c.req.query("season") || "26/27";
  const idsParam = c.req.query("ids");
  const namesParam = c.req.query("names");
  const ids = idsParam ? idsParam.split(",").map(Number).filter(Number.isFinite) : undefined;
  const names = namesParam ? namesParam.split(",").filter(Boolean) : undefined;

  const card = await buildRadarComparison({ entityType, ids, names, league, season });
  if (!card) return c.json({ error: "Could not build radar comparison" }, 404);
  return c.json({ card });
});

// Hybrid News Sync Workflow Endpoint
app.get("/api/news/status", (c) =>
  c.json({
    lastSyncDate: getLastNewsSyncDate() || "2026-11-28",
  }),
);

app.get("/api/news/list", async (c) => {
  const limit = Math.min(80, Math.max(5, Number(c.req.query("limit") || 40)));
  const documents = await listRagNewsDocuments(limit);
  return c.json({
    lastSyncDate: getLastNewsSyncDate() || "2026-11-28",
    total: documents.length,
    documents,
  });
});

app.post("/api/news/sync", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const res = await runHybridNewsSyncWorkflow({
    force: true,
    clubQuery: typeof body?.club === "string" ? body.club : undefined,
  });
  return c.json(res);
});

// In-App Trace Summary Endpoint
app.get("/api/traces", (c) => {
  const sessionId = c.req.query("sessionId");
  return c.json({ traces: getRecentTraces(sessionId) });
});

// Active background chat runs per sessionId (supports "Continue in Background" on route change)
const activeSessionRuns = new Map<
  string,
  { abortController: AbortController; startedAt: number }
>();

// Anvia Streaming Chat Endpoint (`POST /api/chat`)
app.post("/api/chat", async (c) => {
  const rawBody = await c.req.json();
  const body = parseClientStreamRequest(rawBody);
  if (body.type !== "messages") {
    return c.json({ error: "This endpoint accepts messages only." }, 400);
  }

  const sessionId =
    (typeof rawBody?.metadata?.sessionId === "string" ? rawBody.metadata.sessionId : undefined) ||
    c.req.query("sessionId") ||
    "default-session";

  const modelId =
    (typeof rawBody?.metadata?.modelId === "string" ? rawBody.metadata.modelId : undefined) ||
    c.req.query("model") ||
    DEFAULT_MODEL_ID;

  // Cancel any stale run for the exact same sessionId
  const prevRun = activeSessionRuns.get(sessionId);
  if (prevRun) {
    prevRun.abortController.abort();
    activeSessionRuns.delete(sessionId);
  }

  const abortController = new AbortController();
  activeSessionRuns.set(sessionId, { abortController, startedAt: Date.now() });

  const sourceEvents = agentToClientStream({
    events: runHalfspaceAgent({
      messages: body.messages,
      memory: {
        store: memoryStore,
        session: { sessionId, userId: c.get("user")?.id || "default-user" },
      },
      modelId,
      abortSignal: abortController.signal,
    }),
  });

  // Decoupled background pump: keeps draining the agent stream to completion
  // even if the browser navigates away ("Lanjut di Background"), unless explicitly stopped.
  const iterator = sourceEvents[Symbol.asyncIterator]();
  const events: AsyncIterable<any> = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          const step = await iterator.next();
          if (step.done) {
            if (activeSessionRuns.get(sessionId)?.abortController === abortController) {
              activeSessionRuns.delete(sessionId);
            }
          }
          return step;
        },
        async return() {
          // Client disconnected (e.g. navigated away). Continue draining in background!
          void (async () => {
            try {
              while (!abortController.signal.aborted) {
                const res = await iterator.next();
                if (res.done) break;
              }
            } catch {
              // ignore aborted/background stream error
            } finally {
              if (activeSessionRuns.get(sessionId)?.abortController === abortController) {
                activeSessionRuns.delete(sessionId);
              }
            }
          })();
          return { value: undefined, done: true };
        },
      };
    },
  };

  return createClientStreamResponse({ events });
});

// Session History & Background Run Status Endpoints (per-user isolated)
app.get("/api/session", async (c) => {
  const userId = c.get("user")?.id;
  const sessions = await memoryStore.listSessions(50, userId);
  return c.json({ sessions });
});

app.get("/api/session/:id/status", (c) => {
  const id = c.req.param("id");
  const run = activeSessionRuns.get(id);
  return c.json({
    isRunning: Boolean(run),
    startedAt: run?.startedAt ?? null,
  });
});

app.post("/api/session/:id/stop", (c) => {
  const id = c.req.param("id");
  const run = activeSessionRuns.get(id);
  if (run) {
    run.abortController.abort();
    activeSessionRuns.delete(id);
    return c.json({ stopped: true });
  }
  return c.json({ stopped: false });
});

app.get("/api/session/:id", async (c) => {
  const id = c.req.param("id");
  const userId = c.get("user")?.id;
  const conversation = await memoryStore.getSessionConversation(id, userId);
  if (!conversation) {
    return c.json({ conversation: { messages: [] } });
  }
  return c.json({ conversation });
});

app.delete("/api/session/:id", async (c) => {
  const id = c.req.param("id");
  const userId = c.get("user")?.id;
  await memoryStore.clear({ scope: { sessionId: id, userId } });
  return c.json({ ok: true });
});

// Mount MCP Producer Server at `/mcp` (`liga1-intelligence-mcp`) — protected by `MCP_API_KEY`
const mcpHandler = createMcpHandler(() => createLiga1McpServer());

function hasValidMcpKey(c: any): boolean {
  const expected = (process.env.MCP_API_KEY || "").trim();
  if (!expected) return false;
  const authHeader = c.req.header("authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : undefined;
  const candidate = (bearer || c.req.header("x-mcp-api-key") || c.req.header("x-api-key") || "").trim();
  if (!candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.all("/mcp", (c) => {
  if (!hasValidMcpKey(c)) {
    return c.json(
      {
        error: "Unauthorized. Pass Authorization: Bearer <MCP_API_KEY> (or x-mcp-api-key header).",
      },
      401,
    );
  }
  return mcpHandler.fetch(c.req.raw);
});

// Serve built React SPA (`apps/web/dist`) in production single-origin container
if (HAS_WEB_DIST) {
  app.use("/assets/*", serveStatic({ root: path.relative(process.cwd(), WEB_DIST_DIR) }));
  app.get("/favicon.svg", (c) => {
    const svgPath = path.join(WEB_DIST_DIR, "favicon.svg");
    if (fs.existsSync(svgPath)) {
      c.header("Content-Type", "image/svg+xml");
      c.header("Cache-Control", "public, max-age=86400");
      return c.body(fs.readFileSync(svgPath));
    }
    return c.notFound();
  });
  app.get("/favicon.ico", (c) => c.redirect("/favicon.svg", 301));
  app.get("*", (c) => {
    const html = fs.readFileSync(path.join(WEB_DIST_DIR, "index.html"), "utf8");
    return c.html(html);
  });
}

const port = Number(process.env.PORT ?? 8000);

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`========================================================`);
  console.log(`🚀 Halfspace API, Studio & MCP Server listening on http://localhost:${info.port}`);
  console.log(`   Chat Stream: POST http://localhost:${info.port}/api/chat`);
  console.log(`   Studio API:  GET  http://localhost:${info.port}/api/studio/options`);
  console.log(`   MCP Server:  POST http://localhost:${info.port}/mcp`);
  console.log(`========================================================`);
});

export type AppType = typeof app;
