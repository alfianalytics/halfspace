# Documentation Index (`docs/`)

This folder is the single source of truth for **human engineers** and **AI coding agents** working on **Halfspace** (Indonesia Super League Intelligence & Visual Report Assistant).

Follows the Devscale Software Factory knowledge-base pattern (`erp-mock`):

```text
docs/
├── README.md                  # This index
├── decision/                  # Architectural Decision Records (ADRs) — numbered 0001..NNNN
│   ├── 0001-pnpm-monorepo-and-anvia-stack.md
│   ├── 0002-readonly-postgres-and-pgvector-rag.md
│   ├── 0003-workflow-vs-agent-boundary.md
│   ├── 0004-mcp-producer-and-consumer-architecture.md
│   ├── 0005-inline-visual-report-cards-in-chat.md
│   ├── 0006-evals-and-lens-observability.md
│   ├── 0007-multi-league-aggregation-and-materialized-caches.md
│   ├── 0008-llm-gateway-sumopod-and-strict-json-tools.md
│   ├── 0009-editorial-night-desk-ui-and-open-composer.md
│   ├── 0010-24-metric-team-style-and-interactive-visual-studio.md
│   ├── 0011-upcoming-fixtures-table-and-auto-opponent-prematch.md
│   ├── 0012-self-healing-sql-and-schema-introspection.md
│   ├── 0013-python-analytics-sandbox.md
│   ├── 0014-deepseek-pro-standings-tool-and-simulation-guards.md
│   ├── 0015-background-chat-continuation-and-navigation-guard.md
│   ├── 0016-reasoning-drawer-and-html-to-image-export.md
│   ├── 0017-single-origin-docker-vps-deployment.md
│   ├── 0018-pizza-radar-and-dynamic-custom-visual.md
│   ├── 0019-player-market-value-scouting.md
│   ├── 0020-session-auth-and-demo-account.md
│   ├── 0021-league-scoped-prematch-and-position-xi.md
│   ├── 0022-regenerate-and-response-variants.md
│   ├── 0023-persistent-rag-sync-news-drawer-and-live-prematch-web.md
│   ├── 0024-side-aware-prematch-xi-roster-guard-and-pitch-mirror.md
│   ├── 0025-mcp-http-api-key-authentication.md
│   ├── 0026-invite-only-auth-and-admin-user-management.md
│   ├── 0027-per-user-session-isolation.md
│   └── 0028-python3-sandbox-binary-fallback.md
├── product/                   # Product scope, domain rules, and Open Questions
│   ├── 0001-halfspace-scope.md
│   ├── 0002-player-scouting-and-metrics.md
│   ├── 0003-prematch-and-lineup-prediction.md
│   └── 0004-visual-report-templates.md
└── rules/                     # Coding, data, and workflow conventions for AI agents
    ├── architecture.md
    ├── client.md
    ├── database.md
    ├── server.md
    ├── styling.md
    └── workflow.md
```

## How AI Agents Must Use This Folder

1. **`docs/decision/` (Why we built it this way)**:
   - Immutable records of architectural choices (`Status`, `Date`, `Context`, `Decision`, `Consequences`).
   - Never overwrite an accepted decision to reverse it; create a new numbered file (e.g. `0007-...`) and mark the old one `Superseded by 0007`.
2. **`docs/product/` (What the product does & Open Questions)**:
   - Defines business logic, football analytics formulas (`PAdj`, true position share, proxy metrics), Liga 1 quota rules, and visual report payloads.
   - Each product file has an **`## Open questions`** section at the bottom. If an AI agent encounters an ambiguous domain edge case, it must **not** guess silently—either ask the user or record the ambiguity under `## Open questions`.
3. **`docs/rules/` (How code must be written)**:
   - Strict rules by layer (`architecture`, `server`, `client`, `database`, `styling`, `workflow`).
