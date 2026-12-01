# 0014: Switch Default Model to `deepseek-v4-pro` (`temperature: 0.1`), Add `get_league_standings`, and Harden Simulation Sanity Guards

- Status: Accepted (Updates default model in `0008`)
- Date: 2026-12-01

## Context

Diagnosis of session `chat-amnq0259` (*"berapa probabilitas manchester united degradasi musim ini?"*) revealed three failure modes when running `deepseek-v4.1-flash:fast`:
1. **Mid-stream self-contradictions**: The fast model streamed an unverified rank (`20`) and remaining matches (`12`) in the opening sentence, then corrected itself (`19`, `26`) later in the same message.
2. **Unchecked NumPy array indexing bug**: The model wrote `np.sort(pts, axis=1)[:, 17]` (ascending index `17` = 3rd place ≈ 74 pts) instead of index `2` (18th place ≈ 32–36 pts), and blindly rationalized `74 points` as the relegation safety threshold.
3. **Sandbox friction**: Passing `data` as a JSON string + missing `isinstance`/`type` builtins in `sandbox.ts` caused 4 wasted retry turns before computing the result.

## Decision

1. **Upgrade Default Model & Lower Temperature (`packages/agents/src/models.ts`, `agent.ts`, `.env`)**:
   - Switched `DEFAULT_MODEL_ID` to `deepseek-v4-pro` and set `temperature: 0.1` on `Agent` for deterministic reasoning and clean final prose.
2. **Deterministic `get_league_standings` Tool (`packages/db/src/analytics.ts`, `tools.ts`, `mcp-server/src/server.ts`)**:
   - Added `get_league_standings(league, season)` computing exact `rank`, `played`, `remainingMatches`, `gf`, `ga`, `gd`, and `pts` from `sofascore.fact_match`.
3. **Harden Python Sandbox (`packages/agents/src/sandbox.ts`) & Sanity Rules (`instructions.ts`)**:
   - Auto-parsed stringified JSON `DATA` in `runner.py` and added `isinstance` and `type` to `__builtins__`.
   - Added explicit anti-self-contradiction and simulation sanity-check rules (verifying ascending `np.sort` indices and realistic relegation thresholds) in `instructions.ts`.

## Consequences

- Eliminates ad-hoc standings SQL errors, wasted sandbox retries, mid-stream self-contradictions, and inverted percentile/threshold reporting.
