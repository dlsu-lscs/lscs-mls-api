# Multi-target root Dockerfile for lscs-mls-api.
# The repository separates `legacy-v1/` (Express/MySQL) and `api-v2/`
# (Fastify/PostgreSQL/Drizzle). Root builds FAIL CLOSED unless an explicit
# `API_TARGET=api-v2` build-arg is supplied.
#
# Usage:
#   docker build --build-arg API_TARGET=api-v2 -t lscs-mls-api:v2 .
# Or point Dokploy's Dockerfile path directly to `api-v2/Dockerfile`
# with build path `/api-v2`.

ARG API_TARGET=unset

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS target-unset
RUN printf '%s\n' \
  'ERROR: Explicit --build-arg API_TARGET=api-v2 is required.' \
  'PR #57 migrated the backend to api-v2/ (Fastify/PostgreSQL/Drizzle).' \
  'Pass --build-arg API_TARGET=api-v2 or use api-v2/Dockerfile.' >&2 \
  && exit 1

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS target-legacy-v1
RUN printf '%s\n' \
  'ERROR: legacy-v1 is deprecated and not container-ready.' \
  'PR #57 migrated the active backend to api-v2/ (Fastify/PostgreSQL/Drizzle).' >&2 \
  && exit 1

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS deps-api-v2
WORKDIR /app
COPY api-v2/package.json api-v2/package-lock.json ./
RUN npm ci --ignore-scripts

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS prod-deps-api-v2
WORKDIR /app
COPY api-v2/package.json api-v2/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS builder-api-v2
WORKDIR /app
COPY --from=deps-api-v2 /app/node_modules ./node_modules
COPY api-v2/package.json api-v2/package-lock.json api-v2/tsconfig.json ./
COPY api-v2/src ./src
RUN npm run build

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS target-api-v2
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000

RUN apk upgrade --no-cache && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /usr/local/lib/node_modules/corepack /usr/local/bin/corepack

COPY --chown=node:node --from=prod-deps-api-v2 /app/node_modules ./node_modules
COPY --chown=node:node --from=builder-api-v2 /app/dist ./dist
COPY --chown=node:node api-v2/package.json ./package.json
COPY --chown=node:node api-v2/drizzle ./drizzle
COPY --chown=node:node api-v2/src/db/PostgreSQL-Translated.sql ./schema/PostgreSQL-Translated.sql

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "dist/index.js"]

FROM target-${API_TARGET} AS final
