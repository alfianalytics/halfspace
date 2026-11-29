# 0008: Sumopod LLM Gateway, Cross-Session User Memory, and Strict JSON Tool Outputs

- Status: Accepted
- Date: 2026-11-28

## Context

1. **Model & Gateway**: During testing, the default gateway key needed to route through `https://ai.sumopod.com/v1` with `deepseek-v4.1-flash:fast` as the fast cost-effective default (alongside DeepSeek v4 Pro, GPT-4o, and Gemini 3.7 Flash options).
2. **Cross-Session Memory**: Users requested saving preferences, watchlists, and personal context across separate chat sessions when explicitly asked.
3. **Runtime Tool Output Bug (`ToolCallError`)**: In live `/api/chat` runs, `@anvia/core` rejected tool results containing `undefined` optional fields, `Date` objects, or `BigInt` values from PostgreSQL (`ToolCallError: Tool output must be a string, a strict JSON value, or ToolOutput.content(...)`), causing the agent to loop until `maxTurns: 8`.

## Decision

1. **Gateway & Model Configuration (`packages/agents/src/models.ts`)**:
   - Configured `OpenAIClient` with `OPENAI_BASE_URL` (`https://ai.sumopod.com/v1`) and `DEFAULT_MODEL_ID = "deepseek-v4.1-flash:fast"`.
2. **Persistent User Facts (`packages/db/src/client.ts`, `packages/agents/src/tools.ts`)**:
   - Added `halfspace.user_facts` table and `remember_user_fact` tool so explicit user preferences persist across sessions and are injected into agent context.
3. **Strict JSON Enforcement (`packages/agents/src/tools.ts`)**:
   - Added `toStrictJson(...)` helper (stripping `undefined`, serializing `Date` to ISO strings, and converting `BigInt` to `Number`) and wrapped all 9 agent tool return values.

## Consequences

- Eliminated `ToolCallError` loops across all 7 live chat modes (verified 18/18 passing in `scripts/e2e-verify.ts`).
- Note: `packages/agents/src/evals/` and agent tests should continue verifying strict JSON compliance whenever new tools are added.
