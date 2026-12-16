# syntax=docker/dockerfile:1
# Multi-stage: install production dependencies in one stage, copy only what runs into a slim, non-root image.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    TZ=Asia/Kolkata \
    PORT=8080
RUN apk add --no-cache tzdata tini
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node scripts/setup.js scripts/seed.js ./scripts/
COPY --chown=node:node config ./config
COPY --chown=node:node kb ./kb
COPY --chown=node:node public ./public
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
# tini forwards SIGTERM so the graceful shutdown in server.js / worker.js runs
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
