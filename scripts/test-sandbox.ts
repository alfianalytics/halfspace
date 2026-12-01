import { runPythonAnalyticsSandbox } from "../packages/agents/src/sandbox.js";

async function main() {
  console.log("=== 1. TEST CASE: MONTE CARLO RELEGATION & TITLE SIMULATION (10,000 RUNS) ===");
  const standingsData = {
    teams: [
      { name: "Persib Bandung", pts: 24, xgDiffPerMatch: 0.85 },
      { name: "Borneo FC", pts: 23, xgDiffPerMatch: 0.72 },
      { name: "Persija Jakarta", pts: 20, xgDiffPerMatch: 0.45 },
      { name: "Persik Kediri", pts: 11, xgDiffPerMatch: -0.15 },
      { name: "Semen Padang", pts: 8, xgDiffPerMatch: -0.45 },
      { name: "Isenmulang Kalteng FC", pts: 7, xgDiffPerMatch: -0.55 },
    ],
    remainingMatches: 23,
    nSimulations: 10000,
  };

  const mcRes = await runPythonAnalyticsSandbox({
    data: standingsData,
    code: `
import numpy as np
rng = np.random.default_rng(42)
teams = DATA["teams"]
rem = DATA["remainingMatches"]
n_sim = DATA["nSimulations"]

title_counts = {t["name"]: 0 for t in teams}
releg_counts = {t["name"]: 0 for t in teams}

for _ in range(n_sim):
    sim_pts = []
    for t in teams:
        # Expected pts/match ~ 1.38 + 0.55 * xgDiffPerMatch
        exp_ppm = max(0.4, min(2.4, 1.38 + 0.55 * t["xgDiffPerMatch"]))
        p_win = min(0.75, max(0.1, exp_ppm / 2.7))
        p_draw = 0.25
        p_loss = max(0.05, 1.0 - p_win - p_draw)
        probs = np.array([p_win, p_draw, p_loss])
        probs = probs / probs.sum()
        outcomes = rng.choice([3, 1, 0], size=rem, p=probs)
        sim_pts.append((t["name"], t["pts"] + int(outcomes.sum())))
    sim_pts.sort(key=lambda x: x[1], reverse=True)
    title_counts[sim_pts[0][0]] += 1
    for name, _ in sim_pts[-2:]:
        releg_counts[name] += 1

RESULT = {
    t["name"]: {
        "title_pct": round(title_counts[t["name"]] / n_sim * 100, 1),
        "relegation_pct": round(releg_counts[t["name"]] / n_sim * 100, 1),
    }
    for t in teams
}
`,
  });
  console.log("Monte Carlo ok:", mcRes.ok, "durationMs:", mcRes.durationMs);
  console.log("Monte Carlo RESULT:", mcRes.result);
  if (!mcRes.ok || !mcRes.result) throw new Error("Monte Carlo simulation failed");

  console.log("\n=== 2. TEST CASE: POISSON MATCH SCORELINE (PERSIK VS ISENMULANG) ===");
  const poissonRes = await runPythonAnalyticsSandbox({
    data: { homeXg: 1.27, awayXg: 0.93 },
    code: `
import math
def pois(lam, k):
    return (lam ** k) * math.exp(-lam) / math.factorial(k)

hx, ax = DATA["homeXg"], DATA["awayXg"]
p_home = p_draw = p_away = p_over25 = p_btts = 0.0
scores = []
for i in range(7):
    for j in range(7):
        p = pois(hx, i) * pois(ax, j)
        scores.append((f"{i}-{j}", round(p * 100, 2)))
        if i > j: p_home += p
        elif i == j: p_draw += p
        else: p_away += p
        if i + j >= 3: p_over25 += p
        if i >= 1 and j >= 1: p_btts += p

scores.sort(key=lambda x: x[1], reverse=True)
RESULT = {
    "home_win_pct": round(p_home * 100, 1),
    "draw_pct": round(p_draw * 100, 1),
    "away_win_pct": round(p_away * 100, 1),
    "over_2_5_pct": round(p_over25 * 100, 1),
    "btts_pct": round(p_btts * 100, 1),
    "top_scores": scores[:3],
}
`,
  });
  console.log("Poisson ok:", poissonRes.ok, "durationMs:", poissonRes.durationMs);
  console.log("Poisson RESULT:", poissonRes.result);
  if (!poissonRes.ok || !poissonRes.result) throw new Error("Poisson simulation failed");

  console.log("\n=== 3. TEST CASE: SECURITY / ISOLATION GUARDRAILS ===");
  const attacks = [
    { name: "Block os import", code: "import os\nRESULT = os.listdir('.')" },
    { name: "Block open() file read", code: "f = open('../../.env')\nRESULT = f.read()" },
    { name: "Block __subclasses__ escape", code: "RESULT = ().__class__.__base__.__subclasses__()" },
  ];
  for (const atk of attacks) {
    const res = await runPythonAnalyticsSandbox({ code: atk.code });
    if (res.ok) throw new Error(`Security check failed: ${atk.name} was allowed!`);
    console.log(`✅ BLOCKED [${atk.name}]: ${res.error?.split("\n").pop()}`);
  }

  console.log("\nALL 5 SANDBOX TESTS PASSED!");
  process.exit(0);
}

void main();
