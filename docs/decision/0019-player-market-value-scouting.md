# ADR 0019: Player Market Value (`marketValueEur`) in Scouting & Player Reports

- **Status**: Accepted
- **Date**: 2026-12-03

## Context

`sofascore.dim_player` stores `market_value` (in EUR) for both Liga 1 and Top European League players. However, `fetchSeasonPlayerCohort`, `scoutLiga1Players`, and `getPlayerReportData` in `packages/db/src/analytics.ts` did not select or expose `market_value`, and rule #10 in `packages/agents/src/instructions.ts` listed contract/salary values without explicitly noting that Sofascore market valuations ARE available. As a result, transfer-budget scouting queries (e.g. finding affordable left-backs) caused the agent to incorrectly abstain.

## Decision

1. **Expose `marketValueEur` in `packages/db/src/analytics.ts` and `schemas.ts`**:
   - Add `marketValueEur?: number` to `RawAggregatedPlayer`, `PlayerScoutingCardSchema`, and `PeerComparisonPointSchema`.
   - Select `p.market_value` in `fetchSeasonPlayerCohort`, map it to rounded EUR (`marketValueEur`), and require `fromAgg.some((x) => x.marketValueEur !== undefined)` when reading `halfspace.agg_player_season_v2` so stale cached cohorts automatically refresh once.
   - Include `marketValueEur` in `scoutLiga1Players` shortlist + comparison card points and in `getPlayerReportData` card payloads.
2. **Clarify `packages/agents/src/instructions.ts` Rule #10**:
   - Explicitly instruct the agent that `marketValueEur` (from `sofascore.dim_player.market_value` in EUR) **is available** for transfer budget and affordability scouting, while private salary/wage figures, contract expiry/clauses, internal medical files, GPS sprint speeds, and betting odds remain out of scope.

## Consequences

- `scout_players` and `get_player_report` return real EUR market valuations alongside per-90 tactical metrics and percentiles.
- Existing `halfspace.agg_player_season_v2` rows without `marketValueEur` transparently recompute on first access without requiring manual DB truncation.
