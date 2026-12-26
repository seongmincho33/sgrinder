#!/usr/bin/env bash
# Builds the release archive: the program, the web UI, examples and the license.
# Usage: scripts/package.sh <name, for example linux-x64>
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
name="sgrinder-$version-$1"
(cd web && npm ci && VITE_API=http npm run build)
cargo build --release --locked -p sgrinder
rm -rf "dist/$name"
mkdir -p "dist/$name"
cp target/release/sgrinder README.md LICENSE "dist/$name/"
cp -r examples "dist/$name/examples"
cp -r web/dist "dist/$name/web"
tar -C dist -czf "dist/$name.tar.gz" "$name"
(cd dist && shasum -a 256 "$name.tar.gz" > "$name.tar.gz.sha256")
echo "dist/$name.tar.gz"
