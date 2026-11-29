# 0011: Upcoming Fixtures Integration (`sofascore.fact_upcoming_match`) and Auto-Opponent Pre-Match Resolution

- Status: Accepted
- Date: 2026-11-28

## Context

Previously, the Home Matchweek Slate queried `sofascore.fact_match WHERE home_score IS NULL`, which returned postponed historical matches instead of real upcoming matchweek fixtures. Once `sofascore.fact_upcoming_match` (containing 1,444 scheduled fixtures across 7 active competitions with WIB kickoff timestamps) was ingested into PostgreSQL, the Home UI, Pre-Match engine, and Agent needed to use it directly.

## Decision

1. **Primary Upcoming Source (`packages/db/src/analytics.ts`)**:
   - Added `getUpcomingFixtures(options)` querying `sofascore.fact_upcoming_match` (`status_type = 'notstarted'`, ordered chronologically `ASC`) and formatting kickoff times directly in WIB (`TO_CHAR(match_datetime, ...)` without double-shifting UTC).
   - Updated `getFeaturedLiga1Fixtures` and `/api/fixtures?league=...` to read from `fact_upcoming_match` (with `fact_match` as secondary fallback).
2. **Multi-League Matchweek Slate (`apps/web/src/routes/index.tsx`)**:
   - Added quick league switcher pills (`LIGA 1 | EPL | LALIGA | SERIE A | UCL`) on the Home Matchweek Slate.
3. **Auto-Opponent Resolution in Pre-Match (`get_prematch_context`) & `get_upcoming_fixtures` Tool**:
   - Made `awayTeam` optional in `getPrematchContext`: when a user asks about a single club's next match (e.g. *"prediksi lineup persib untuk next match"*), it automatically resolves the next scheduled opponent, round, and WIB kickoff from `sofascore.fact_upcoming_match`.
   - Registered `get_upcoming_fixtures` in both `packages/mcp-server/src/server.ts` and `packages/agents/src/tools.ts`.

## Consequences

- Single-club pre-match prompts and schedule queries always reflect real upcoming fixtures across Liga 1 and European leagues.
- Verified via `scripts/e2e-verify.ts` (`18/18 PASSED`).
