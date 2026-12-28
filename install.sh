#!/bin/sh
# Installs or updates sgrinder on Linux and macOS, without root:
#   curl -fsSL https://github.com/seongmincho33/sgrinder/releases/latest/download/install.sh | sh
#
# SGRINDER_VERSION=0.1.0   installs that version instead of the latest one
# SGRINDER_BASE_URL=...    downloads from a mirror, for networks without GitHub access
set -eu

main() {
    app="${XDG_DATA_HOME:-$HOME/.local/share}/sgrinder"
    bin="$HOME/.local/bin"

    case "$(uname -s)" in
        Linux) os=linux ;;
        Darwin) os=macos ;;
        *) fail "this script supports Linux and macOS. On Windows, use install.ps1" ;;
    esac
    case "$(uname -m)" in
        x86_64 | amd64) arch=x64 ;;
        arm64 | aarch64) arch=arm64 ;;
        *) fail "there is no build for $(uname -m) yet" ;;
    esac
    if [ "$os" = linux ] && ldd --version 2>&1 | grep -qi musl; then
        fail "Alpine Linux is not supported by this build. Use a Linux with glibc, such as Debian or Ubuntu"
    fi

    base="https://github.com/seongmincho33/sgrinder/releases"
    if [ -n "${SGRINDER_BASE_URL:-}" ]; then
        base="${SGRINDER_BASE_URL%/}"
    elif [ -n "${SGRINDER_VERSION:-}" ]; then
        base="$base/download/v${SGRINDER_VERSION#v}"
    else
        base="$base/latest/download"
    fi

    name="sgrinder-$os-$arch"
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    echo "Downloading $name"
    curl -fsSL "$base/$name.tar.gz" -o "$tmp/$name.tar.gz" || fail "cannot download $base/$name.tar.gz"
    curl -fsSL "$base/$name.tar.gz.sha256" -o "$tmp/$name.tar.gz.sha256" || fail "cannot download the checksum"
    (cd "$tmp" && sha256 -c "$name.tar.gz.sha256" >/dev/null) || fail "the download is damaged (checksum mismatch)"
    tar -xzf "$tmp/$name.tar.gz" -C "$tmp"
    "$tmp/$name/sgrinder" --version >/dev/null || fail "this build does not run on this system"

    # Only the program lives here. Scripts and results are in ~/.sgrinder.
    mkdir -p "$(dirname "$app")" "$bin"
    rm -rf "$app"
    mv "$tmp/$name" "$app"
    ln -sf "$app/sgrinder" "$bin/sgrinder"

    echo "Installed $("$bin/sgrinder" --version) in $app"
    if [ "$(command -v sgrinder || true)" = "$bin/sgrinder" ]; then
        echo "Start it with: sgrinder start"
    else
        echo "Start it with: $bin/sgrinder start"
        echo "To type just \"sgrinder\", add this line to your shell profile:"
        echo "  export PATH=\"\$HOME/.local/bin:\$PATH\""
    fi
}

sha256() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}

fail() {
    echo "error: $1" >&2
    exit 1
}

# Called on the last line, so a download that stops halfway runs nothing.
main
