# ADR 0022: Chat Regenerate & Response Variant Switcher (`Response 1 / 2`)

- **Status**: Accepted
- **Date**: 2026-12-05

## Context

Users want to regenerate an assistant response when exploring alternative tactical angles or visual layouts, and compare previous vs newly generated responses (`Response 1 / 2`) directly in the thread like ChatGPT.

## Decision

1. **Snapshot & Regenerate via `@anvia/react` `useChat` (`apps/web/src/components/chat-screen.tsx`)**:
   - Before calling `chat.regenerate()` on the latest assistant message, snapshot the current `UIMessage` into `variantsByTurn[turnKey]` (keyed by the preceding user message ID).
   - When streaming finishes (`!streaming`), capture the newly generated `UIMessage` into `variantsByTurn[turnKey]` and persist both `variantsByTurn` and `activeIdxByTurn` in `localStorage` (`halfspace_variants_${sessionId}`).
2. **Variant Switcher UI**:
   - Render a compact `< Response N / M >` pill alongside the `Regenerate` button below the assistant message. Switching calls `chat.setMessages(...)` with the chosen `UIMessage` so Markdown, Reasoning, and Visual Report Cards swap cleanly.
