# List the recipes
default:
    @just --list

# Server and web app together, reloaded as you type: http://localhost:3401
[parallel]
dev: dev-server dev-web

# On its own port: 3400 may be your own Agora, and the web app would then change it.
[private]
dev-server:
    {{ require("watchexec") }} --restart --watch crates --watch Cargo.toml -- cargo run --bin agora -- --data-dir data/dev --port 3402

[private]
[working-directory("web")]
dev-web: deps
    bun run dev

# One binary with the web app inside: target/release/agora
build: web
    cargo build --release --locked --bin agora

# Everything CI tests
test: deps
    cargo test --workspace --locked
    cd web && bun run test

# Formats the Rust and the web app
fmt: deps
    cargo fmt --all
    cd web && bun run format

# Everything CI checks without running the code
lint: web
    cargo fmt --all --check
    cargo clippy --workspace --all-targets --locked -- -D warnings
    cargo deny check
    cd web && bun run lint && bun run type-check && bun run i18n
    shellcheck install.sh

# Rewrite web/src/lib/types.gen.ts from the Rust types
types:
    cargo test -p agora-types

[private]
[working-directory("web")]
deps:
    bun install --frozen-lockfile

[private]
[working-directory("web")]
web: deps
    bun run build
