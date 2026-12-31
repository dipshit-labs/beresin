FROM golang:1.27-alpine AS build
WORKDIR /src

COPY apps/api/go.mod apps/api/go.sum ./
RUN go mod download
COPY apps/api/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/beresin .

FROM alpine:3.24
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S beresin && adduser -S -D -H -G beresin beresin
WORKDIR /app
ENV MIGRATIONS_DIR=/app/database/migrations

COPY --from=build /out/beresin /usr/local/bin/beresin
COPY database/migrations/ ./database/migrations/
COPY contracts/messaging/v1/schemas/ ./contracts/messaging/v1/schemas/
COPY contracts/messaging/v2/schemas/ ./contracts/messaging/v2/schemas/
COPY contracts/request-form/v2/schemas/ ./contracts/request-form/v2/schemas/
COPY contracts/http/internal/v2/openapi.yaml ./contracts/http/internal/v2/openapi.yaml
COPY contracts/http/v2/openapi.yaml ./contracts/http/v2/openapi.yaml

USER beresin
EXPOSE 8080
ENTRYPOINT ["beresin"]
CMD ["serve"]
