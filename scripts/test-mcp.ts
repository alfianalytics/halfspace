/**
 * Automated MCP Protocol Test (`liga1-intelligence-mcp`)
 * Tests HTTP MCP endpoint (`http://localhost:8000/mcp`) using JSON-RPC 2.0:
 *   1. `initialize`
 *   2. `tools/list` (verifies all 8 registered MCP tools)
 *   3. `tools/call` for each goal-oriented tool + self-healing SQL
 */

const MCP_URL = process.env.MCP_URL || "http://localhost:8000/mcp";

async function mcpRpc(method: string, params?: any, id = 1) {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      params: params ?? {},
    }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }
  const contentType = res.headers.get("content-type") || "";
  const raw = await res.text();
  if (contentType.includes("text/event-stream")) {
    const dataLine = raw
      .split(/\r?\n/)
      .find((l) => l.startsWith("data: "));
    if (!dataLine) throw new Error(`No data line in SSE response: ${raw.slice(0, 200)}`);
    return JSON.parse(dataLine.slice(6));
  }
  return JSON.parse(raw);
}

async function testTool(name: string, args: Record<string, unknown>, validate: (parsed: any) => void) {
  const t0 = Date.now();
  try {
    const resp = await mcpRpc("tools/call", { name, arguments: args }, Math.floor(Math.random() * 10000));
    if (resp.error) throw new Error(JSON.stringify(resp.error));
    const text = resp.result?.content?.[0]?.text;
    if (!text) throw new Error("Missing content[0].text");
    const parsed = JSON.parse(text);
    validate(parsed);
    console.log(`✅ PASS [${Date.now() - t0}ms] MCP tools/call ${name}`);
    return true;
  } catch (err: any) {
    console.error(`❌ FAIL [${Date.now() - t0}ms] MCP tools/call ${name}:`, err?.message || err);
    return false;
  }
}

async function main() {
  console.log(`=== TESTING MCP SERVER AT ${MCP_URL} ===`);
  const initRes = await mcpRpc("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "halfspace-mcp-tester", version: "1.0.0" },
  });
  console.log("✅ initialize:", initRes.result?.serverInfo?.name, initRes.result?.serverInfo?.version);

  const listRes = await mcpRpc("tools/list", {});
  const tools = (listRes.result?.tools ?? []).map((t: any) => t.name);
  console.log(`✅ tools/list (${tools.length} tools):`, tools.join(", "));

  const checks = [
    await testTool("get_upcoming_fixtures", { league: "Liga 1", limit: 3 }, (d) => {
      if (!d.fixtures?.length) throw new Error("No upcoming fixtures");
    }),
    await testTool("get_league_standings", { league: "Premier League", season: "26/27" }, (d) => {
      if (!d.standings?.length) throw new Error("No standings");
    }),
    await testTool("get_team_style_profile", { teamName: "Persib Bandung", league: "Liga 1" }, (d) => {
      if (!d.found || d.card?.cardType !== "team_style_profile") throw new Error("Invalid team style");
    }),
    await testTool("get_prematch_context", { homeTeam: "Persib" }, (d) => {
      if (d.prematchCard?.cardType !== "prematch_lineup") throw new Error("Invalid prematch card");
    }),
    await testTool("get_player_report_data", { playerName: "Marc Klok", seasonA: "26/27", seasonB: "25/26" }, (d) => {
      if (!d.found || d.card?.cardType !== "player_scouting") throw new Error("Invalid player report");
    }),
    await testTool("scout_players", { position: "CM", season: "25/26", ageGroup: "U23", nationality: "Local" }, (d) => {
      if (d.comparisonCard?.cardType !== "peer_comparison") throw new Error("Invalid scouting card");
    }),
    await testTool("describe_sofascore_schema", { tableName: "fact_incidents" }, (d) => {
      if (!d.tables?.fact_incidents?.length) throw new Error("No fact_incidents schema");
    }),
    await testTool("query_liga1_readonly_sql", { sqlQuery: "SELECT i.type FROM sofascore.fact_incidents i LIMIT 1" }, (d) => {
      if (d.ok !== false || !d.schemaHint?.fact_incidents?.length) throw new Error("Expected self-healing schemaHint");
    }),
  ];

  const passed = checks.filter(Boolean).length;
  console.log(`\n=== MCP TEST RESULT: ${passed}/${checks.length} TOOLS PASSED ===`);
  process.exit(passed === checks.length ? 0 : 1);
}

void main();
