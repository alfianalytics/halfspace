# ADR 0027: Per-User Chat Session Isolation

- **Status**: Accepted
- **Date**: 2026-12-07

## Context

Previously, `memoryStore.listSessions()`, `getSessionConversation()`, and `clear()` queried `halfspace.chat_sessions` globally without filtering by `user_id`. Once invite-only multi-user accounts were introduced (ADR 0026), newly invited users could see all historical sessions in the sidebar.

## Decision

1. **Scope `HalfspaceMemoryStore` Queries by `userId` (`packages/db/src/client.ts`)**:
   - `listSessions(limit, userId)` filters `WHERE user_id = $1` when `userId` is supplied.
   - `getSessionConversation(sessionId, userId)` and `clear({ scope: { sessionId, userId } })` verify `user_id === userId` before returning or deleting a session.
2. **Pass Authenticated `c.get("user")?.id` in Session Routes (`apps/api/src/index.ts`)**:
   - `GET /api/session`, `GET /api/session/:id`, and `DELETE /api/session/:id` enforce per-user ownership.
3. **Migrate Existing Historical Sessions**:
   - Reassign pre-existing `halfspace.chat_sessions` rows (`default-user` / `usr_demo_halfspace`) to Alfian's admin account (`usr_a1d50333159c4694`).
