# syntax=docker/dockerfile:1
# Verda API server. Build from the repository root:
#   docker build -f apps/server/Dockerfile -t verda-server .
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS deps
RUN npm install -g pnpm@10.28.0
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY apps/mobile/package.json apps/mobile/
COPY packages/crypto/package.json packages/crypto/

FROM deps AS build
RUN pnpm install --frozen-lockfile --filter "@verda/server..."
COPY packages/crypto packages/crypto
COPY apps/server apps/server
RUN pnpm --filter @verda/server build

FROM deps AS prod
RUN pnpm install --frozen-lockfile --prod --filter @verda/server

FROM ${NODE_IMAGE}
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000 STORAGE_DIR=/data/storage
WORKDIR /app
COPY --from=prod /repo/node_modules node_modules
COPY --from=prod /repo/apps/server/node_modules apps/server/node_modules
COPY --from=build /repo/apps/server/dist apps/server/dist
COPY apps/server/package.json apps/server/
RUN mkdir -p /data/storage && chown -R node:node /data
USER node
WORKDIR /app/apps/server
EXPOSE 4000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
