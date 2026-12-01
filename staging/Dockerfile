# Staging's one image: the api and game programs, and the launcher that runs both.
# Build from the repo root: docker build -f staging/Dockerfile --build-arg GIT_SHA=$(git rev-parse HEAD) .
# Production builds api/Dockerfile and game/Dockerfile; keep the Go image and build flags the same.
FROM golang:1.27.4-bookworm AS build
WORKDIR /src
COPY golib/ golib/
COPY api/go.mod api/go.sum api/
COPY game/go.mod game/go.sum game/
RUN cd golib && go mod download && cd ../api && go mod download && cd ../game && go mod download
COPY api/ api/
COPY game/ game/
ARG GIT_SHA=unknown
RUN cd api && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.commit=${GIT_SHA}" -o /out/api ./cmd/api
RUN cd game && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.commit=${GIT_SHA}" -o /out/game ./cmd/game
RUN cd golib && CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/staging ./cmd/staging

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/api /out/game /out/staging /
USER nonroot:nonroot
EXPOSE 3001 3002
ENTRYPOINT ["/staging"]
