# 0009: Editorial Night Desk Design System and Open Conversational Composer

- Status: Accepted (Supersedes visual theme in `0005`)
- Date: 2026-11-28

## Context

The initial dark UI with a rigid 3-tab selector above the Home prompt composer felt overly constrained ("AI slop" / rigid form tabs) rather than an inviting editorial football intelligence desk. After reviewing 3 design samples, **Option A — Editorial Night Desk** was selected, alongside a request to remove the rigid 3-tab selector on `/` in favor of a free-form conversational prompt with subtle inspiration prompts.

## Decision

1. **Editorial Night Desk Visual Language (`apps/web/src/styles.css`, `apps/web/src/components/reports/visual-cards.tsx`)**:
   - **Palette**: `#0F172A` Deep Slate canvas, `#0B1120` rail, `1px` `#334155` hairline dividers (eliminating nested card boxes and generic neon gradients).
   - **Typography**: *Playfair Display* (editorial headlines), *Archivo* (UI & body), and *JetBrains Mono* (tabular numerals & technical metric codes).
   - **Semantic Accents**: `#6EE7B7` Mint (top tier / U-23), `#38BDF8` Sky (mid-high / studio), `#FF6350` Coral (weakness / 50-50 doubtful).
   - **Dual Metric Naming**: Every metric row displays a plain tactical label paired with its monospace technical code (e.g., `Goal Threat Quality` + `non_pen_xg_p90`).
2. **Open Conversational Home (`apps/web/src/routes/index.tsx`)**:
   - Removed the rigid 3-tab selector above the composer; replaced with a single open textarea that auto-routes via `runPreflightWorkflow` and subtle clickable inspiration rows below it.
3. **Markdown Image Guard (`apps/web/src/components/chat-screen.tsx`)**:
   - Added `[&_img]:hidden` on chat markdown so accidental `![...](...)` links from the LLM never display broken image icons alongside the real React visual cards.

## Consequences

- Users can type any question naturally without picking a mode tab first.
- Visual cards share a cohesive, publication-grade editorial aesthetic across both AI Chat and Visual Studio Lab.
