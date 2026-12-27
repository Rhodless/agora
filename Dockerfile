# syntax=docker/dockerfile:1

# The recipe for the Linux binaries: static, so that they run on any distribution. There is no image to run: Agora works
# with the tools you are signed in to, on your own machine.
#
#   docker build --target binary --output dist .

FROM --platform=$BUILDPLATFORM oven/bun:1.4.0-slim AS web-build
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web .
RUN bun run build

# The release replaces this stage with what it has already built (--build-context).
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
