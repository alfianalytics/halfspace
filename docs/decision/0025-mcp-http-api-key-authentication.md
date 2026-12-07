# ADR 0025: Bearer API Key Authentication (`MCP_API_KEY`) for HTTP `/mcp` Endpoint

- **Status**: Accepted
- **Date**: 2026-12-07

## Context

While `/api/*` endpoints are protected by `halfspace_session` cookie authentication (ADR 0020), the public HTTP `/mcp` endpoint (`https://halfspace.alfianhakim.web.id/mcp`) remained unauthenticated. Even though all database queries are read-only and bounded, leaving `/mcp` open allows arbitrary external callers to query the production PostgreSQL instance.

## Decision

1. **Enforce `MCP_API_KEY` on `/mcp` (`apps/api/src/index.ts` & `packages/mcp-server/src/mcp-http.ts`)**:
   - Require `MCP_API_KEY` via `Authorization: Bearer <MCP_API_KEY>` (or `x-mcp-api-key` / `x-api-key`), verified in constant time with `crypto.timingSafeEqual`.
   - Fail closed (`401 Unauthorized`) if the key is missing, invalid, or unset.
2. **Automatic Internal MCP Client Header Injection (`packages/agents/src/mcp.ts`)**:
   - Automatically attach `Authorization: Bearer ${process.env.MCP_API_KEY}` when `McpClient` connects to configured HTTP MCP servers so `mcp.json` remains secret-free in version control.
