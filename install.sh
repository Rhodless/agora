#!/bin/sh
# Installs Agora in ~/.local/bin, or updates it. Needs no root access and changes nothing else.
#
#   sh install.sh            the latest version
#   sh install.sh v0.1.0     a given version
set -eu

REPOSITORY=https://github.com/Rhodless/agora

fail() {
    echo "agora: $1" >&2
    exit 1
}

platform() {
    os=$(uname -s) arch=$(uname -m)
    # A shell under Rosetta says x86_64 on an Apple silicon Mac.
    if [ "$os" = Darwin ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then arch=arm64; fi
    case $arch in
        arm64 | aarch64) arch=aarch64 ;;
        x86_64 | amd64) arch=x86_64 ;;
        *) fail "no binary for $arch processors. Build from source: $REPOSITORY" ;;
    esac
    case $os in
        Darwin) echo "$arch-apple-darwin" ;;
        Linux) echo "$arch-unknown-linux-musl" ;;
        *) fail "no binary for $os. On Windows, use WSL. Or build from source: $REPOSITORY" ;;
    esac
}

sha256() {
    if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# In a function, called on the last line: a download cut halfway runs nothing.
main() {
    target=$(platform)
    archive=agora-$target.tar.gz
    if [ $# -gt 0 ]; then from=$REPOSITORY/releases/download/$1; else from=$REPOSITORY/releases/latest/download; fi

    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    trap 'exit 1' HUP INT TERM

    echo "Downloading $from/$archive"
    for file in "$archive" SHA256SUMS; do
        curl -fsSL --proto '=https' --retry 3 -o "$tmp/$file" "$from/$file" || fail "could not download $from/$file"
        # Some versions of curl say that all went well after a 404 that they tried again.
        [ -s "$tmp/$file" ] || fail "could not download $from/$file"
    done
    expected=$(awk -v name="$archive" '$2 == name { print $1 }' "$tmp/SHA256SUMS")
    [ -n "$expected" ] || fail "SHA256SUMS does not list $archive"
    [ "$(sha256 "$tmp/$archive")" = "$expected" ] || fail "the checksum does not match. Nothing was installed."
    tar -xzf "$tmp/$archive" -C "$tmp" agora

    bin=$HOME/.local/bin
    mkdir -p "$bin"
    # Renamed into place: a running Agora keeps its file, and an interrupted install leaves the old version whole.
    install -m 755 "$tmp/agora" "$bin/.agora.new"
    mv -f "$bin/.agora.new" "$bin/agora"
    echo "Installed $("$bin/agora" --version) in $bin"

    case :$PATH: in
        *":$bin:"*) echo "Start it with: agora" ;;
        *) echo "Start it with: $bin/agora (add $bin to your PATH to type only: agora)" ;;
    esac
}

main "$@"
