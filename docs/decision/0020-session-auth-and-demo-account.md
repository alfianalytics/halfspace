# ADR 0020: Cookie-Based Session Authentication & 1-Click Demo Account

- **Status**: Accepted
- **Date**: 2026-12-05

## Context

Halfspace is now deployed behind HTTPS at `https://halfspace.alfianhakim.web.id`. To protect the AI chat, scouting studio, and session endpoints from unauthenticated public usage while keeping onboarding frictionless for evaluators and demos, we need lightweight authentication with a built-in demo account.

## Decision

1. **PostgreSQL `halfspace.users` + `scrypt` Password Hashing (`packages/db/src/auth.ts`)**:
   - Store users in `halfspace.users` (`id`, `email`, `name`, `role`, `password_hash`, `created_at`) using Node's native `crypto.scryptSync` + per-user random salt (`timingSafeEqual` verification).
   - Auto-seed a persistent demo account on startup (`demo@halfspace.id` / `halfspace-demo`, role `demo`).
   - Support self-service registration (`POST /api/auth/register`) for new analyst accounts.
2. **Stateless HMAC-SHA256 `HttpOnly` Cookie (`halfspace_session`)**:
   - Signed with `AUTH_SECRET` (falling back to `OPENAI_API_KEY` or dev default), 7-day TTL, `SameSite=Lax`, and `Secure` when served over HTTPS (`x-forwarded-proto` / `https://`).
   - API middleware protects all `/api/*` routes except `/api/health` and `/api/auth/*`, and passes `user.id` into `memoryStore` in `POST /api/chat`. `/mcp` remains accessible for MCP clients.
3. **Editorial Login Gate UI (`apps/web/src/components/login-gate.tsx`)**:
   - Root layout checks `/api/auth/me`; unauthenticated visitors see the `LoginGate` with a **1-click "Masuk Langsung dengan Akun Demo"** button (plus visible demo credentials) alongside standard login and registration forms.

## Consequences

- Zero extra auth dependencies added to the monorepo.
- Evaluators can enter immediately with one click (`POST /api/auth/demo`), while custom users can register and persist their own `halfspace.user_facts`.
