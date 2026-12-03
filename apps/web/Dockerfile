# syntax=docker/dockerfile:1
# Verda web app (PWA) served by nginx, which also proxies /api to the API server.
#   docker build -f apps/web/Dockerfile -t verda-web .
#   docker run -e API_UPSTREAM=http://server:4000 -p 8080:80 verda-web
ARG NODE_IMAGE=node:22-bookworm-slim
# base images can point to a mirror/private registry: --build-arg NODE_IMAGE=… --build-arg NGINX_IMAGE=…
ARG NGINX_IMAGE=nginx:stable-alpine

FROM ${NODE_IMAGE} AS build
RUN npm install -g pnpm@10.28.0
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/desktop/package.json apps/desktop/
COPY apps/mobile/package.json apps/mobile/
COPY packages/crypto/package.json packages/crypto/
RUN pnpm install --frozen-lockfile --filter "@verda/web..."
COPY packages/crypto packages/crypto
COPY apps/web apps/web
RUN pnpm --filter @verda/web build && find apps/web/dist -name '*.map' -delete

FROM ${NGINX_IMAGE}
ENV API_UPSTREAM=http://server:4000 VERDA_API_URL="" NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY infra/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY infra/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --chmod=755 infra/nginx/40-verda-runtime-config.sh /docker-entrypoint.d/40-verda-runtime-config.sh
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
