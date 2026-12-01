# 0012: Self-Healing SQL Error Hints and Schema Introspection (`describe_sofascore_schema`)

- Status: Accepted
- Date: 2026-12-01

## Context

During ad-hoc follow-ups, the AI agent occasionally guessed non-existent column names in `query_liga1_readonly_sql` (e.g., `i.type` instead of `i.incident_type` on `sofascore.fact_incidents`, or `m.home_team_name` on `sofascore.fact_match` which stores `home_team_id` instead of team names). Each failed guess forced extra turns querying `information_schema.columns`, risking `maxTurns` exhaustion.

## Decision

1. **Cached Schema Dictionary & Verified Join Patterns (`packages/db/src/client.ts`)**:
   - Added `getSofascoreSchemaDictionary(tableName?)` querying `information_schema.columns` for `sofascore.*` once and caching column names + data types in memory alongside verified JOIN patterns.
2. **Self-Healing SQL Executor (`executeSelfHealingReadOnlySql`)**:
   - Wrapped `queryReadOnly` so PostgreSQL `42703` (*undefined column*) and `42P01` (*undefined table*) errors are caught and returned cleanly with `ok: false`, `error`, `schemaHint` (exact columns of the referenced tables), and `verifiedJoinPatterns`.
3. **Explicit Schema Introspection Tool (`describe_sofascore_schema`)**:
   - Registered `describe_sofascore_schema` in both `packages/agents/src/tools.ts` and `packages/mcp-server/src/server.ts` so the agent can inspect exact columns in 1 deterministic call before running custom SQL.
   - Raised `maxTurns` from `8` to `14` in `packages/agents/src/agent.ts` and instructed the agent not to re-query `fact_incidents` / `fact_match` when `get_prematch_context` already covers form and seasonal cards.

## Consequences

- Ad-hoc SQL queries self-correct in 1 turn instead of wasting 3–5 trial-and-error turns.
- All schema hints are dynamically sourced from PostgreSQL `information_schema.columns`, so they never drift from the live database.
