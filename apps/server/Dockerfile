# Verda web app and API. Run from the repository root.
# docker build -f apps/server/Dockerfile -t verda-web .
FROM node:22-bookworm-slim

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable \
    && apt-get update \
    && apt-get install -y --no-install-recommends gettext-base nginx \
    && rm -f /etc/nginx/sites-enabled/default \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter @verda/server... --filter @verda/web... \
    && pnpm -r --filter @verda/server --filter @verda/web build

WORKDIR /app/apps/server
ENV NODE_ENV=production VERDA_PUBLIC_WEB=true
EXPOSE 10000
CMD ["bash", "deploy/start.sh"]
