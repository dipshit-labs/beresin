FROM node:24-alpine3.24 AS build
WORKDIR /app
ENV CI=1 NEXT_TELEMETRY_DISABLED=1 NEXT_STANDALONE=1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN npm install --global pnpm@12.30.1 \
    && pnpm --filter web... install --frozen-lockfile --ignore-scripts --no-runtime

COPY tsconfig.base.json ./
COPY apps/web/ apps/web/
RUN pnpm --config.verify-deps-before-run=false --filter web build

FROM alpine:3.24
RUN apk add --no-cache ca-certificates libstdc++ \
    && addgroup -S beresin && adduser -S -D -H -G beresin beresin
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000

COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build --chown=beresin:beresin /app/apps/web/.next/standalone/ ./
COPY --from=build /app/apps/web/.next/static/ ./apps/web/.next/static/
COPY --from=build /app/apps/web/public/ ./apps/web/public/

USER beresin
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
