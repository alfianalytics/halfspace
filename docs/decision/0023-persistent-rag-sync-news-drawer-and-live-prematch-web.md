# ADR 0023: Persistent RAG Sync Metadata, News Browser Drawer & Mandatory Live Pre-Match Web News

- **Status**: Accepted
- **Date**: 2026-12-05

## Context

1. `getLastNewsSyncDate()` previously read `.local-rag-store.json` inside the container filesystem, causing `LAST RAG SYNC` to reset to `2026-11-28` after every Docker rebuild even though documents were stored in PostgreSQL `halfspace.rag_documents`.
2. Users had no way in the UI to inspect the list of stored/synced RAG news and regulations.
3. For non-Liga 1 pre-match previews (e.g. Liverpool vs Chelsea), skipping Liga 1 RAG left `relevantNewsAndRules` empty unless the agent proactively searched live team news.

## Decision

1. **PostgreSQL `halfspace.rag_sync_meta`**:
   - Persist `last_sync_date` in `halfspace.rag_sync_meta` inside `upsertRagDocuments()` and hydrate `cachedLastSyncDate` on startup inside `ensureHalfspaceSchema()` (falling back to `MAX(published_date)` of `category = 'news'`).
2. **RAG News List Endpoint & Sidebar Modal**:
   - Export `listRagNewsDocuments()` from `@halfspace/db` and expose `GET /api/news/list` in `apps/api`.
   - Add a **"Lihat Daftar Berita & Dokumen RAG"** modal in `apps/web/src/routes/__root.tsx` with category filters (`Semua`, `Berita Live & Curated`, `Regulasi & Metodologi`) and source links.
3. **Mandatory Live Web Search + Auto-RAG Persistence**:
   - Update `packages/agents/src/instructions.ts` rule #5 so whenever `relevantNewsAndRules` is empty (especially European matches like Liverpool vs Chelsea), the agent **must** call `search_live_football_web`.
   - Upgrade `search_live_football_web` (`packages/agents/src/tools.ts`) to cover both Liga 1 and European leagues and automatically persist fetched live articles into `halfspace.rag_documents`.
