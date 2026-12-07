# ADR 0026: Invite-Only Access & Admin User Management (CLI + In-App Modal)

- **Status**: Accepted
- **Date**: 2026-12-07

## Context

To protect production LLM and web-search quotas on `https://halfspace.alfianhakim.web.id`, public self-registration (`POST /api/auth/register`) and the 1-click demo login bypass were disabled in favor of invite-only access controlled by the admin.

## Decision

1. **Disable Public Registration**:
   - `POST /api/auth/register` returns `403` (`Invite-Only`), and `LoginGate` renders a pure email + password login form without a registration toggle.
2. **Admin User Management (`packages/db/src/auth.ts`, `apps/api/src/index.ts`, `scripts/manage-users.ts`)**:
   - Add `listUsers`, `upsertInvitedUser`, and `deleteUserByIdOrEmail` in `@halfspace/db`.
   - Expose admin-gated endpoints (`GET/POST /api/admin/users`, `DELETE /api/admin/users/:id` requiring `role === "admin"`) plus an In-App **"Kelola User"** modal in `__root.tsx` for admin accounts.
   - Add CLI helpers `pnpm user:list`, `pnpm user:add`, and `pnpm user:delete`.
