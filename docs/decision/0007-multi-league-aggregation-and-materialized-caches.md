# 0007: Multi-League Aggregation (8 Leagues / 23 Seasons) and Materialized Cache Tables

- Status: Accepted
- Date: 2026-11-28

## Context

Initially, Halfspace aggregated only Indonesia Super League (`tournament_id = 1015`) on demand per request. When expanding to support all 8 leagues and 23 seasons stored in `sofascore.*` (Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, UEFA Champions League, EFL Championship, and Liga 1), cold on-the-fly SQL aggregations over `fact_player_x_match_stats` and `fact_team_x_match_stats` took 1.2–8 seconds and risked hitting statement timeouts.

## Decision

1. **Multi-League & Season Resolver (`packages/db/src/schemas.ts`)**:
   - Added `TOURNAMENTS` and `resolveLeagueAndSeason(league, season)` supporting all 8 leagues across 23 seasons.
2. **Materialized Cache Tables in `halfspace` Schema (`packages/db/src/client.ts`)**:
   - Created `halfspace.agg_player_season_v2` (storing 22 per-90/PAdj metrics per player-season) and `halfspace.agg_team_style_all` (storing 24 team style & performance metrics across 6 situations per team-season).
   - Guarded DDL initialization with a singleton `halfspaceInitPromise` to prevent concurrent `CREATE TABLE` race conditions.
3. **In-Memory TTL Cache + Startup Pre-Warm (`apps/api/src/index.ts`)**:
   - Raised `queryReadOnly` aggregation timeout to `25000ms–30000ms` for cold builds, backed by a 10-minute in-memory TTL cache and non-blocking startup pre-warming for Liga 1 (`26/27` and `25/26`).

## Consequences

- Read-only safety on `sofascore.*` is preserved; all writes stay strictly inside `halfspace.*`.
- Warm requests (all Liga 1 and previously visited European leagues) respond in `<100ms`, while first-time European league loads materialize once into `halfspace.*`.
