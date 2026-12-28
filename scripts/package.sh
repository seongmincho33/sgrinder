#!/usr/bin/env bash
# Builds a release archive: the program, the web UI, examples and the license.
# Usage: scripts/package.sh linux-x64|linux-arm64|macos-arm64|macos-x64|windows-x64
#
# Archive names carry no version, so .../releases/latest/download/<name> always works.
set -euo pipefail
cd "$(dirname "$0")/.."
case "$1" in
  # cargo-zigbuild links against an old glibc, so the program also runs on old servers
  # (glibc 2.17: CentOS 7 and newer). A static musl build ran about 18% slower.
  linux-x64)   out=x86_64-unknown-linux-gnu;  export PGO_ZIG=2.17 ;;
  linux-arm64) out=aarch64-unknown-linux-gnu; export PGO_ZIG=2.17 ;;
  macos-arm64) out=aarch64-apple-darwin ;;
  macos-x64)   out=x86_64-apple-darwin ;;
  windows-x64)
    out=x86_64-pc-windows-msvc
    # No Visual C++ runtime to install, and no assembler needed to build.
    export RUSTFLAGS="-C target-feature=+crt-static" AWS_LC_SYS_PREBUILT_NASM=1 ;;
  *) echo "unknown platform: $1" >&2; exit 2 ;;
esac
name="sgrinder-$1"
(cd web && npm ci && VITE_API=http npm run build)
rm -rf "dist/$name"
mkdir -p "dist/$name"
if [ "$1" = windows-x64 ]; then
  # Profile-guided optimization made no measurable difference on Windows.
  cargo build --release --locked -p sgrinder --target "$out"
  cp "${CARGO_TARGET_DIR:-target}/$out/release/sgrinder.exe" "dist/$name/"
else
  PGO_TARGET=$out scripts/build-pgo.sh "dist/$name/sgrinder"
fi
cp README.md LICENSE "dist/$name/"
cp -r examples "dist/$name/examples"
cp -r web/dist "dist/$name/web"
cd dist
if [ "$1" = windows-x64 ]; then
  file="$name.zip"
  rm -f "$file"
  7z a -bso0 "$file" "$name"
else
  file="$name.tar.gz"
  tar -czf "$file" "$name"
fi
# macOS may only have shasum, Git Bash on Windows only sha256sum.
if command -v sha256sum >/dev/null; then sha256sum "$file"; else shasum -a 256 "$file"; fi > "$file.sha256"
echo "dist/$file"
