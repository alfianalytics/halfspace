# 0018: Polar Pizza Chart, Spider Radar Comparison, and Dynamic Custom Visual Tool (`render_custom_visual`)

- Status: Accepted (Extends `0005` & `0010`)
- Date: 2026-12-02

## Context

Users wanted richer visual variety beyond the original 6 preset cards—specifically polar percentile **Pizza Charts**, multi-entity **Spider/Radar Comparisons**, and the ability for the AI agent to generate **dynamic, non-template visualizations** (such as Monte Carlo probability distributions, 15-minute goal timelines, or custom charts) on demand.

## Decision

1. **Polar Percentile Pizza Chart (`PlayerScoutingCard` `Bars | Pizza Chart` toggle)**:
   - Added `chartStyle?: "bars" | "pizza"` to `PlayerScoutingCardSchema` and `get_player_report_data`.
   - Built an Editorial Night Desk SVG radial slice renderer colored by metric group (`Shooting` Coral, `Creating` Sky, `Passing` Mint, `Touches & Duels` Amber, `Defences PAdj` Violet) with 1-click toggle and PNG export.
2. **Head-to-Head Spider/Radar Comparison (`compare_radar`, `/api/studio/radar`, `RadarComparisonCard`)**:
   - Added `buildRadarComparison` in `packages/db/src/team-style.ts` supporting 2–3 players or 2–3 clubs across normalized `0–100` percentiles, exposed in both AI Chat and `/studio`.
3. **Dynamic Generative Visual Tool (`render_custom_visual`, `CustomVisualHtmlCard`)**:
   - Added `render_custom_visual` accepting self-contained HTML/inline SVG styled in Editorial Night Desk colors.
   - Rendered inside a strict `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) to isolate custom visuals from the parent DOM while supporting PNG export.

## Consequences

- Halfspace now covers both 8 deterministic Editorial templates and open-ended generative HTML/SVG visualizations grounded in PostgreSQL and Python Sandbox outputs.
