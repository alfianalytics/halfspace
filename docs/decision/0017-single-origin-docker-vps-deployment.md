# 0017: Single-Origin Docker Deployment on Sumopod VPS (`43.156.98.98:8100`)

- Status: Accepted
- Date: 2026-12-01

## Context

We evaluated both available VPSes:
- **Sumopod VPS (`43.156.98.98`)**: 2 vCPU, 3.6 GiB RAM (2.4 GiB available), 59 GB disk (31 GB free), currently running `tactical-unit-app-1` on port `3000`.
- **Tencent DB VPS (`43.156.8.165`)**: 2 vCPU, 1.9 GiB RAM (849 MiB available, ~1 GB swap used), 40 GB disk (75% used), running `football_postgres` (`5432`) and `football_cloudbeaver` (`8978`).

Deploying Halfspace onto the Sumopod VPS avoids overloading the DB VPS while keeping low-latency `43.156.x.x` connectivity to PostgreSQL.

## Decision

1. **Single-Origin Production Serving (`apps/api/src/index.ts`)**:
   - Built `apps/web/dist` with `VITE_API_URL=""` so all frontend requests use relative `/api/*` paths.
   - Configured Hono to serve `/assets/*` and SPA fallback routes from `apps/web/dist` when present, exposing `/api/health` for healthchecks alongside `/api/*` and `/mcp`.
2. **Dockerized Runtime with Python Sandbox (`Dockerfile`, `docker-compose.yml`)**:
   - Base image `node:22-bookworm-slim` with `python3` and `python3-numpy` installed so `run_python_analytics_sandbox` runs identically in production.
   - Mapped container port `8000` to host port **`8100`** (`8100:8000`) so `tactical-unit` on port `3000` remains untouched.

## Consequences

- Halfspace runs as a single self-contained Docker container (`halfspace-app`) on `http://43.156.98.98:8100` with zero CORS issues and full Python Monte Carlo/Poisson sandbox support.
