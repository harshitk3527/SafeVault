.PHONY: run build test test-integration lint docker-up docker-down

run:
	@set -a; if [ -f .env ]; then . ./.env; fi; set +a; \
	  MONGODB_URI="$${MONGODB_URI:-mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true}" go run ./cmd/server

build:
	go build -trimpath -o bin/safevault ./cmd/server

test:
	go test -race ./...

test-integration:
	SAFEVAULT_TEST_MONGODB_URI="$${SAFEVAULT_TEST_MONGODB_URI:-mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true}" go test -race -count=1 ./tests/integration/...

lint:
	test -z "$$(gofmt -l cmd internal tests)"
	go vet ./...
	go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...

docker-up:
	docker compose up --build -d

docker-down:
	docker compose down
