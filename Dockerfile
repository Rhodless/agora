# syntax=docker/dockerfile:1

# Agora in a container. Models reached with an API key work as is.
#
# Subscriptions do not: they need the vendor's command line tool, signed in, and a sandbox around it, which containers
# forbid by default. To use yours, install the binary on the machine where you are signed in (see install.sh).

FROM --platform=$BUILDPLATFORM oven/bun:1.4.0-slim AS web-build
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web .
RUN bun run build

# The release replaces this stage, and `binary` below, with what it has already built (--build-context).
FROM scratch AS web
COPY --from=web-build /src/web/out /

FROM rust:1-alpine3.25 AS build
# Kernel headers, for the C part of the TLS library.
RUN apk add --no-cache linux-headers
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates crates
COPY web/messages web/messages
COPY --from=web / web/out
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/src/target \
    cargo build --release --locked --bin agora && install -D target/release/agora /out/agora

FROM scratch AS binary
ARG TARGETARCH
COPY --from=build /out/agora /$TARGETARCH/agora

FROM alpine:3.25
ARG TARGETARCH
RUN adduser -D -u 10001 agora && install -d -o agora -g agora -m 700 /data
COPY --from=binary /$TARGETARCH/agora /usr/local/bin/agora
# By number, so that Kubernetes can tell it is not root.
USER 10001:10001
ENV AGORA_DATA_DIR=/data AGORA_HOST=0.0.0.0
VOLUME /data
EXPOSE 3400
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --start-interval=1s \
    CMD ["wget", "-qO", "/dev/null", "http://127.0.0.1:3400/api/instance"]
CMD ["agora"]
