# syntax=docker/dockerfile:1

# Debian "slim" rather than Alpine: peerjs depends on cbor-extract, whose
# prebuilt binaries in package-lock.json are glibc-only.
ARG NODE_VERSION=24

# ---- Build: install all dependencies, then compile the client and server ----
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build

# ---- Production dependencies only (no vite, tailwind, typescript...) ----
FROM node:${NODE_VERSION}-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# ---- Runtime ----
FROM node:${NODE_VERSION}-slim
# tini forwards SIGTERM to Node, so `docker stop` exits immediately instead of
# waiting 10s and killing the container.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000

COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Admin tool: docker compose exec app node scripts/set-staff-password.cjs superadmin
COPY scripts/set-staff-password.cjs ./scripts/

# Files stay owned by root, so the app can read but not modify its own code.
USER node
EXPOSE 3000

# /api/winning-patterns is public and answers even while the database is down,
# so this checks that the server is up, not the database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/winning-patterns').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.cjs"]
