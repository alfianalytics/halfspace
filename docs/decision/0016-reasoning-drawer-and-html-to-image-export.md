# 0016: Collapsible Reasoning Drawer (`ReasoningBlock`) and `html-to-image` PNG Export

- Status: Accepted (Refines `0005` & `0009`)
- Date: 2026-12-01

## Context

1. **Reasoning Part Rendering**: Switching the default model to `deepseek-v4-pro` emitted `part.type === "reasoning"` chunks in `anvia.client.v3` streams, which previously fell through to `<MessagePrimitive.Part />` unstyled.
2. **PNG Export Failure**: The initial `<svg><foreignObject>` PNG exporter in `visual-cards.tsx` failed to download in browsers because Tailwind v4 stylesheets and web fonts were not inlined into the isolated SVG document.

## Decision

1. **Collapsible `ReasoningBlock` (`apps/web/src/components/chat-screen.tsx`)**:
   - Added a hairline Editorial Night Desk drawer (`ANALYST REASONING PROCESS`) that defaults to collapsed so the primary analytical report stays clean while letting users inspect the reasoning trace on demand.
2. **`html-to-image` High-DPI Exporter (`apps/web/src/components/reports/visual-cards.tsx`)**:
   - Replaced `<svg><foreignObject>` with `html-to-image` (`toPng` at `pixelRatio: 2`), supporting both `Editorial Dark (#0F172A)` and `Transparent Clean` export modes with filename sanitization.

## Consequences

- All 6 visual report cards export crisp 2x PNGs reliably in both AI Chat and Visual Studio Lab (`/studio`).
- Multi-step reasoning output from `deepseek-v4-pro` never clutters the main chat viewport.
