/**
 * Live Multi-Case AI Agent Test Suite (including Python Analytics Sandbox simulations)
 * Exercises `POST /api/chat` (`deepseek-v4-pro`) end-to-end across:
 *   1. Monte Carlo Liga 1 Title & Relegation Simulation (`get_league_standings` + `run_python_analytics_sandbox`)
 *   2. Poisson Match Scoreline Probability (`get_team_style_profile` + `run_python_analytics_sandbox`)
 *   3. Pre-Match Predicted XI & Quota Check (`get_prematch_context`)
 *   4. Cross-League Player Scouting (`scout_players` Premier League)
 */

const API_BASE = process.env.API_URL || "http://localhost:8000";

async function runLiveCase(
  label: string,
  prompt: string,
  requiredTools: string[],
  expectedCardType?: string,
) {
  const t0 = Date.now();
  const sessionId = `tc-${label.toLowerCase().replace(/[^a-z0-9]/g, "-")}-${Date.now()}`;
  console.log(`\n▶ Running [${label}]...`);

  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "messages",
      messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
      metadata: { sessionId },
    }),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }

  const raw = await res.text();
  const events: any[] = [];
  for (const line of raw.split("\n").filter(Boolean)) {
    try {
      const obj = JSON.parse(line);
      if (obj.type === "stream_event" && obj.event) events.push(obj.event);
    } catch {
      // ignore
    }
  }

  const runErrors = events.filter((e) => e.type === "error" || (e.type === "run_end" && e.status === "error"));
  const toolResults = events.filter((e) => e.type === "tool_result");
  const calledTools = toolResults.map((e) => e.toolName);
  const sandboxOk = toolResults
    .filter((e) => e.toolName === "run_python_analytics_sandbox")
    .some((e) => e.result?.output?.ok === true);
  const cards = toolResults
    .map((e) => e.result?.output?.visualCard?.cardType)
    .filter(Boolean);
  const textOut = events
    .filter((e) => e.type === "text_delta")
    .map((e) => e.delta)
    .join("");
  const reasoningChars = events
    .filter((e) => e.type === "reasoning_delta")
    .map((e) => e.delta || "")
    .join("").length;

  const missingTools = requiredTools.filter((t) => !calledTools.includes(t));
  const cardOk = !expectedCardType || cards.includes(expectedCardType);
  const sandboxReqOk = !requiredTools.includes("run_python_analytics_sandbox") || sandboxOk;

  if (runErrors.length > 0 || missingTools.length > 0 || !cardOk || !sandboxReqOk || textOut.length < 100) {
    console.error(
      `❌ FAIL [${Date.now() - t0}ms] ${label}`,
      JSON.stringify({ runErrors, calledTools, missingTools, cards, sandboxOk, textLen: textOut.length }),
    );
    return false;
  }

  console.log(
    `✅ PASS [${Date.now() - t0}ms] ${label}\n   Tools=[${calledTools.join(" -> ")}] Cards=[${cards.join(", ")}] ReasoningChars=${reasoningChars} TextLen=${textOut.length}`,
  );
  console.log(`   Excerpt: ${textOut.replace(/\s+/g, " ").slice(0, 220)}...`);
  return true;
}

async function main() {
  const results = [
    await runLiveCase(
      "Sandbox Monte Carlo Liga 1",
      "Jalankan simulasi Monte Carlo 5.000 kali di Python sandbox untuk menghitung probabilitas juara dan degradasi klub-klub Liga 1 musim 26/27 berdasarkan klasemen aktual.",
      ["get_league_standings", "run_python_analytics_sandbox"],
    ),
    await runLiveCase(
      "Sandbox Poisson Persita vs Persib",
      "Hitung probabilitas menang, seri, kalah, Over 2.5 gol, dan 3 skor paling mungkin untuk laga Persita Tangerang vs Persib Bandung menggunakan distribusi Poisson di Python sandbox berdasarkan data xG dan pertahanan mereka.",
      ["run_python_analytics_sandbox"],
    ),
    await runLiveCase(
      "Prematch Arema vs Persebaya",
      "Analisis prematch Arema FC vs Persebaya Surabaya dan prediksi Starting XI kedua tim beserta cek kuota U-23.",
      ["get_prematch_context"],
      "prematch_lineup",
    ),
    await runLiveCase(
      "EPL Midfielder Scouting",
      "Carikan gelandang tengah (CM) terbaik di Premier League 26/27 berdasarkan chance creation dan PAdj defense.",
      ["scout_players"],
      "peer_comparison",
    ),
  ];

  const passed = results.filter(Boolean).length;
  console.log(`\n========================================`);
  console.log(`LIVE SANDBOX + FEATURE CASES: ${passed}/${results.length} PASSED`);
  console.log(`========================================`);
  process.exit(passed === results.length ? 0 : 1);
}

void main();
