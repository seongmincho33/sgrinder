# syntax=docker/dockerfile:1
#
# One image for every role: `start` (all in one), `serve` (controller + web UI), `agent`,
# `target`, `run`.
#   docker build -t sgrinder:local .
#
# Stages: web UI (Node) → Rust binary (glibc, release) → distroless runtime (~35 MB).
# glibc instead of musl on purpose: musl's allocator is slow under the many-thread
# allocation pattern of a load generator.

FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web/ ./
# Talk to the real controller API instead of the in-browser mock.
RUN VITE_API=http npm run build

FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY examples ./examples
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p sgrinder \
 && cp target/release/sgrinder /sgrinder \
 && strip /sgrinder \
 && mkdir -p /data /agent-key

FROM gcr.io/distroless/cc-debian12:nonroot
COPY --from=build /sgrinder /usr/local/bin/sgrinder
COPY --from=web /web/dist /app/web
COPY --from=build --chown=65532:65532 /data /data
COPY --from=build --chown=65532:65532 /agent-key /agent-key
COPY examples /app/examples
# Links the published image to the repository on GitHub.
LABEL org.opencontainers.image.source=https://github.com/seongmincho33/sgrinder
ENV SGRINDER_WEB_DIR=/app/web \
    SGRINDER_DATA_DIR=/data \
    SGRINDER_LISTEN=0.0.0.0:7777
EXPOSE 7777
ENTRYPOINT ["/usr/local/bin/sgrinder"]
CMD ["serve"]
