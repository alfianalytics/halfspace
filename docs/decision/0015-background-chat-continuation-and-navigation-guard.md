# 0015: Background Chat Continuation and Navigation Confirmation Guard

- Status: Accepted
- Date: 2026-12-01

## Context

Previously, navigating to another route (e.g., `/studio` or `/`) while an AI chat response was still streaming unmounted `<ChatScreen />` and aborted the HTTP stream immediately, leaving multi-turn tool/simulation sessions (such as `chat-auzv2i69`) paused mid-run.

## Decision

1. **Decoupled Background Stream Pump (`apps/api/src/index.ts`)**:
   - Tracked active session runs in `activeSessionRuns` with an explicit `AbortController`.
   - When the HTTP client disconnects (navigates away), `POST /api/chat` continues draining the agent's async generator to completion in the background so `memoryStore` persists all remaining turns, unless explicitly stopped via `POST /api/session/:id/stop`.
   - Added `GET /api/session/:id/status` returning `{ isRunning, startedAt }`.
2. **TanStack Router Navigation Guard (`apps/web/src/components/chat-screen.tsx`)**:
   - Added `useBlocker({ shouldBlockFn: () => streaming, withResolver: true })` to display an Editorial Night Desk confirmation modal whenever the user tries to leave an active stream, offering:
     - **`Lanjut di Background`**: proceeds with navigation while the server completes the run.
     - **`Stop & Pindah`**: aborts both client and server runs (`POST /api/session/:id/stop`), then proceeds.
     - **`Tetap di Sini`**: cancels navigation.
   - When returning to a session with `isRunning: true`, `ChatScreen` displays a live background-sync banner and polls `router.invalidate()` every 2.5s until completion.

## Consequences

- Users never accidentally lose an ongoing Monte Carlo simulation or pre-match analysis when switching to `/studio` or another thread.
