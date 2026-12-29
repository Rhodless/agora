# syntax=docker/dockerfile:1

# Agora in a container, with the five vendors' tools (docs/self-hosting.md):
#
#   docker build --tag agora .
#
# It is also the recipe for the Linux binaries: static, so that they run on any distribution.
#
#   docker build --target binary --output dist .

# A new version of a tool needs its two new checksums below. Anthropic, OpenAI and Meta publish them. Google publishes a
# SHA-512, which Docker does not check, and xAI nothing: compute theirs.
ARG CLAUDE=2.1.358
ARG CODEX=0.180.0
ARG GEMINI=1.6.4-4620199824064512
ARG MUSE=1.5.5-R11585.1
ARG GROK=1.0.122

FROM scratch AS tools-amd64
ARG CLAUDE CODEX GEMINI MUSE GROK
ADD --chmod=755 --checksum=sha256:b4867406bbf4053e627d466a46dde08b509962e4f0cd240deefc08ed440617d5 \
    https://downloads.claude.ai/claude-code-releases/$CLAUDE/linux-x64/claude /claude
ADD --unpack --checksum=sha256:5e71d014a798f154f0bf569f7b3b580b6506ddc3981fadbe8c7947c9bb8ea008 \
    https://releases.openai.com/codex/releases/$CODEX/codex-x86_64-unknown-linux-musl.tar.gz /codex/
ADD --unpack --checksum=sha256:67034c90fbd89a50bf474a1031c2aef8a4af9233ee9bab085a103636cd417ff0 \
    https://storage.googleapis.com/antigravity-public/antigravity-cli/$GEMINI/linux-x64/cli_linux_x64.tar.gz /gemini/
ADD --chmod=755 --checksum=sha256:cd34211ca3e22a1847108c0ea2631a54f5e682b5c4ccda2312443685cde409af \
    https://lookaside.facebook.com/lookaside/muse/download/?channel=muse&version=$MUSE&file=muse-x86-linux /muse
ADD --chmod=755 --checksum=sha256:a13cf78925562bfd98517f272675d735f6881b4983ca40862bc89dee8f9e87f3 \
    https://x.ai/cli/grok-$GROK-linux-x86_64 /grok

FROM scratch AS tools-arm64
ARG CLAUDE CODEX GEMINI MUSE GROK
ADD --chmod=755 --checksum=sha256:8e28298e689f84b8fbe66f09ecf9acade601a50383a2bf4631bb33dd1c21c401 \
    https://downloads.claude.ai/claude-code-releases/$CLAUDE/linux-arm64/claude /claude
ADD --unpack --checksum=sha256:4ed8e88d543f90fb5d695303f739f3ec50a515cf1d8cf04f6c24e3d5c9b7409c \
    https://releases.openai.com/codex/releases/$CODEX/codex-aarch64-unknown-linux-musl.tar.gz /codex/
ADD --unpack --checksum=sha256:eeade1b2b4f13bb950c1eceea202ba3ed3476ddc09a356ee442c711293361564 \
    https://storage.googleapis.com/antigravity-public/antigravity-cli/$GEMINI/linux-arm/cli_linux_arm64.tar.gz /gemini/
ADD --chmod=755 --checksum=sha256:ca1f71034563d1542d8a0d3a78cf1f2ecc1aa9342fa2976de66de3f04e102a13 \
    https://lookaside.facebook.com/lookaside/muse/download/?channel=muse&version=$MUSE&file=muse-aarch64-linux /muse
ADD --chmod=755 --checksum=sha256:2c57d898e74b9fb4628ed68cae197c8d7bf791414f3b3e541bb082f454167296 \
    https://x.ai/cli/grok-$GROK-linux-aarch64 /grok

FROM tools-$TARGETARCH AS tools

FROM --platform=$BUILDPLATFORM oven/bun:1.4.0-slim AS web-build
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web .
RUN bun run build

# The workflows replace this stage with what they have already built (--build-context).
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

FROM debian:trixie-slim
ARG TARGETARCH
# curl is for the health check. tini buries what is left of a tool that was stopped.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends bubblewrap ca-certificates curl tini \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --create-home agora \
    && install --directory --owner=agora --group=agora --mode=700 /data
# Nearly all of the image. A layer each, which nothing else changes: an update of Agora does not download them again.
COPY --link --from=tools /claude /usr/local/bin/claude
COPY --link --chown=0:0 --from=tools /codex/codex-*-linux-musl /usr/local/bin/codex
COPY --link --from=tools /gemini/antigravity /usr/local/bin/agy
COPY --link --from=tools /muse /usr/local/bin/muse
COPY --link --from=tools /grok /usr/local/bin/grok
COPY --link --from=binary /$TARGETARCH/agora /usr/local/bin/agora
# By number, so that Kubernetes can tell it is not root.
USER 10001:10001
ENV AGORA_DATA_DIR=/data
# Your questions, and the home of the tools: it holds who is signed in.
VOLUME ["/data", "/home/agora"]
EXPOSE 3400
HEALTHCHECK --start-period=10s --start-interval=1s CMD ["curl", "-fsSo", "/dev/null", "http://127.0.0.1:3400/"]
ENTRYPOINT ["tini", "--", "agora"]
