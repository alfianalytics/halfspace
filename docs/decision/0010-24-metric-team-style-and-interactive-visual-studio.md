# 0010: 24-Metric Team Tactical Style Engine and Interactive Visual Studio Lab (`/studio`)

- Status: Accepted (Extends `0005`)
- Date: 2026-11-28

## Context

Users needed two capabilities beyond standard chat Q&A:
1. Deep club-level tactical analysis covering **Playing Style** (*In Possession* & *Out of Possession*), **Performance** (*Attack* & *Defence*), auto-extracted **Strengths & Weaknesses**, **Dominant Formations**, and **Key Players** (*Top Threats* & *Top Creators*) across `All`, `Home`, `Away`, and `Last 6` splits.
2. A **non-chat interactive Visual Studio** where users can pick league, season, team/player level, and customize metrics freely without writing prompts or code, then export PNGs or hand off directly to AI Chat.

## Decision

1. **24-Metric Team Style Engine (`packages/db/src/team-style.ts`)**:
   - Implemented 12 Style metrics (`deep_buildup_g`, `possession`, `field_tilt_3rd_passes`, `dribbles`, `central_progression_3rd`, `patient_3rd`, `patient_all`, `shot_quality`, `forward_press_w_am_f`, `defender_press_g_d_cm`, `high_line`, `discipline_def_actions`) and 12 Performance metrics (`open_play_attack`, `set_piece_attack`, `press_resistance`, `dribbles_completion`, `crosses_completion`, `finishing`, `open_play_defence`, `set_piece_defence`, `disrupt_opp_buildup`, `dribbles_defence`, `crosses_defence`, `saving`) ranked by percentile against each league's `All` distribution.
   - Exposed via `get_team_style_profile` (MCP + Agent tool) and rendered via `TeamStyleProfileCard` with a `Full Season` vs `Last 6 Form` toggle.
2. **Interactive Visual Studio Lab (`apps/web/src/routes/studio.tsx`, `apps/api/src/index.ts`)**:
   - Added `/api/studio/options`, `/api/studio/team-style`, `/api/studio/team-scatter`, `/api/studio/player-card`, `/api/studio/player-scatter`, and `/api/studio/player-ranking`.
   - Added 5 no-code templates across **Team Level** and **Player Level** (22 customizable player metrics across 5 groups), plus a 1-click **`Analisis Grafik Ini dengan AI →`** handoff button.

## Consequences

- Halfspace now supports both conversational AI analysis and direct self-service visual authoring across all 8 leagues.
- Visual card count expanded from 3 to 6 templates (`PlayerScoutingCard`, `PrematchLineupCard`, `PeerComparisonCard`, `TeamStyleProfileCard`, `TeamScatterCard`, `PlayerRankingCard`).
