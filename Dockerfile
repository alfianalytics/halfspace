FROM node:22-bookworm-slim

# Install Python 3 + NumPy for `run_python_analytics_sandbox`
RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-numpy ca-certificates && \
    rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@12.5.1 --activate

WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/agents/package.json ./packages/agents/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/mcp-server/package.json ./packages/mcp-server/package.json

RUN pnpm install --frozen-lockfile

# Copy source code
COPY apps ./apps
COPY packages ./packages

# Build React Web UI with relative `/api/*` same-origin URLs
ENV VITE_API_URL=""
RUN pnpm --filter @halfspace/web build && pnpm typecheck

ENV NODE_ENV=production
ENV PORT=8000

EXPOSE 8000

WORKDIR /app/apps/api
CMD ["pnpm", "run", "start"]
