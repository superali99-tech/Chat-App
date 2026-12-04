# Verda API server. Build it from the repository root:
#   docker build -f apps/server/Dockerfile -t verda-server .
# At runtime it needs PostgreSQL and Redis (DATABASE_URL, REDIS_URL) and the secrets JWT_SECRET and
# OTP_PEPPER (random, 32+ characters each). Every setting is described in apps/server/src/config.ts.
FROM node:22-bookworm-slim

# pnpm in the version package.json names (packageManager)
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter @verda/server... && pnpm --filter @verda/server build

WORKDIR /app/apps/server
ENV NODE_ENV=production
EXPOSE 4000
CMD ["node", "dist/index.js"]
