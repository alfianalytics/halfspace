# 0013: Isolated Python Analytics Sandbox for Probability & Monte Carlo Simulations

- Status: Accepted
- Date: 2026-12-01

## Context

For advanced football analytics questions—such as Monte Carlo relegation/title-race simulations, Poisson match outcome & exact-score probabilities, or xG variance modeling—LLMs cannot reliably compute thousands of iterations in-context. We needed an isolated Python execution sandbox where the agent can pass real PostgreSQL numbers and run deterministic/stochastic models safely.

## Decision

1. **Isolated Python Runner (`packages/agents/src/sandbox.ts`)**:
   - Runs `python -I` (isolated mode) in an ephemeral temp directory with a stripped environment (no `.env` database passwords or API keys).
   - Enforces a Python AST whitelist permitting only `math`, `statistics`, `random`, `json`, `collections`, `itertools`, `functools`, `decimal`, and `numpy`, while blocking `os`, `sys`, `subprocess`, `socket`, `open`, `eval`, `exec`, and dunder attribute escapes (`__subclasses__`, `__globals__`, `__builtins__`).
   - Enforces a 10-second timeout and 512KB output buffer cap.
2. **Agent Tool Integration (`packages/agents/src/tools.ts`)**:
   - Registered `run_python_analytics_sandbox` accepting `code` and optional `data` (exposed as `DATA` in Python) and returning `stdout` + `RESULT` via `toStrictJson(...)`.
   - Updated `packages/agents/src/instructions.ts` so the agent fetches ground-truth stats/fixtures from PostgreSQL first, then runs Python simulations rather than guessing probabilities.

## Consequences

- Halfspace can compute genuine 5,000–10,000-iteration Monte Carlo title/relegation simulations and Poisson match probabilities grounded in live `sofascore.*` data.
- Host filesystem, network, and secrets remain strictly isolated from sandboxed code.
