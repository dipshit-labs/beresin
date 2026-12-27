FROM node:24-alpine3.24 AS dependencies
WORKDIR /app
ENV CI=1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/agent/package.json apps/agent/
RUN npm install --global pnpm@12.30.1 \
    && pnpm --filter agent... install --prod --frozen-lockfile --ignore-scripts --no-runtime

FROM alpine:3.24
RUN apk add --no-cache ca-certificates libstdc++ \
    && addgroup -S beresin && adduser -S -D -H -G beresin beresin
ENV NODE_ENV=production

COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=dependencies /app/node_modules/ /app/node_modules/
COPY --from=dependencies /app/apps/agent/node_modules/ /app/apps/agent/node_modules/
COPY contracts/messaging/v1/schemas/ /app/contracts/messaging/v1/schemas/
COPY contracts/messaging/v2/schemas/ /app/contracts/messaging/v2/schemas/

WORKDIR /app/apps/agent
COPY apps/agent/package.json ./
COPY apps/agent/src/ ./src/

USER beresin
CMD ["node", "src/index.ts"]
