# ADR 0021: League-Scoped Pre-Match RAG, Quota Rules & Position-Aware Starting XI

- **Status**: Accepted
- **Date**: 2026-12-05

## Context

In multi-league pre-match previews (e.g. `Chelsea vs Liverpool FC` in Premier League), `buildTeamPrematchBlock` and `getPrematchContext` in `packages/db/src/analytics.ts` had four cross-league bugs:
1. Liga 1 RAG queries (`searchRagDocuments`) and loose `"Confirmed Out"` fallbacks ran for non-Liga 1 clubs, leaking Liga 1 club news (e.g. Persija Jakarta) into Premier League previews.
2. Liga 1 quota rules (max 6 foreign players, min 1 local U-23 starter) and `quotaCheck` were enforced unconditionally, causing non-Liga 1 squads to drop key foreign players or fail to fill 11 starters.
3. `recentMatches` and `prevCohort` fallbacks hardcoded `LIGA1_TOURNAMENT_ID` instead of using the resolved `tournamentId`.
4. `chosenXI` picked the top 10 outfield players purely by minutes without matching formation slots (`GK`, `CB`, `LB/RB`, `DM`, `CM`, `AM`, `LW/RW`, `ST`), placing attackers in defensive slots.

## Decision

1. **Scope Liga 1 RAG & Quota Rules to `tournamentId === LIGA1_TOURNAMENT_ID`**:
   - Only run Liga 1 club news RAG, regulation RAG, foreign-cap/U-23 selection constraints, and `quotaCheck` output when `isLiga1` is true.
   - Make `TeamPrematchBlockSchema.quotaCheck` optional and only render the Liga 1 U-23/Foreign badge in `PrematchLineupCard` when `team.quotaCheck` is present.
2. **Position-Aware 3-Pass Slot Assignment**:
   - Match `FORMATION_COORDS[predictedFormation]` slots via: Pass 1 (exact `primaryPosition`), Pass 2 (broad `bioPosition`), Pass 3 (remaining outfielders) so all 11 starters are populated in realistic tactical roles.
3. **Pass `tournamentId` into `recentMatches` & `prevCohort` fallbacks**.
