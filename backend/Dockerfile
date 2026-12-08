FROM golang:1.27.4-alpine3.24 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/safevault ./cmd/server

FROM alpine:3.24
RUN apk add --no-cache ca-certificates && addgroup -S safevault && adduser -S -G safevault safevault
COPY --from=build /out/safevault /usr/local/bin/safevault
USER safevault
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-8080}/health" || exit 1
ENTRYPOINT ["/usr/local/bin/safevault"]
