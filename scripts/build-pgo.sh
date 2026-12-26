#!/bin/sh
# Builds sgrinder with profile-guided optimization: build an instrumented binary, run a
# short training load with it, build again with what was learned. The result produces
# about 10% more load per core than `cargo build --release` and behaves the same.
#
#   scripts/build-pgo.sh [OUTPUT]        default: target/pgo/sgrinder
#
# Needs llvm-profdata: `rustup component add llvm-tools` (added if missing). With GCC the
# Lua interpreter and the allocator are optimized too, with other C compilers only the
# Rust code is. Takes about twice as long as a normal release build.
set -eu
cd "$(dirname "$0")/.."
root=$PWD
work=$root/target/pgo
out=${1:-$work/sgrinder}
host=$(rustc -vV | sed -n 's/^host: //p')
profdata=$(rustc --print sysroot)/lib/rustlib/$host/bin/llvm-profdata
[ -x "$profdata" ] || rustup component add llvm-tools

rm -rf "$work/rust" "$work/c" "$work/rust.profdata"
mkdir -p "$work/rust" "$work/c" "$(dirname "$out")"

gcov=
if ${CC:-cc} --version 2>/dev/null | grep -q "Free Software Foundation"; then
  # libgcov itself needs libgcc after it: on arm64 its atomic operations are calls there.
  gcov="-Clink-arg=-lgcov -Clink-arg=-lgcc"
  export PGO_C_DIR="$work/c" PGO_CC="${CC:-cc}" CC="$root/scripts/pgo/cc.sh"
fi

# --target keeps the flags away from build scripts and procedural macros.
build() { # MODE RUSTFLAGS
  PGO_MODE=$1 RUSTFLAGS="${RUSTFLAGS:-} $2" cargo build --release --locked -p sgrinder \
    --target "$host" --target-dir "$work/$1"
}

echo "1/3 instrumented build"
build generate "-Cprofile-generate=$work/rust $gcov"

echo "2/3 training"
bin=$work/generate/$host/release/sgrinder
port=${PGO_PORT:-18099}
"$bin" target --listen "127.0.0.1:$port" >/dev/null &
target=$!
trap 'kill $target 2>/dev/null || true' EXIT
sleep 1
TARGET_URL=http://127.0.0.1:$port "$bin" run -q scripts/pgo/train.lua
kill $target
"$profdata" merge -o "$work/rust.profdata" "$work/rust"

echo "3/3 optimized build"
build use "-Cprofile-use=$work/rust.profdata"
cp "$work/use/$host/release/sgrinder" "$out"
echo "built $out"
