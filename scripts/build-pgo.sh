#!/bin/sh
# Builds sgrinder with profile-guided optimization: build an instrumented binary, run a
# short training load with it, build again with what was learned. The result produces
# about 10% more load per core than `cargo build --release` and behaves the same.
#
#   scripts/build-pgo.sh [OUTPUT]        default: target/pgo/sgrinder
#
# PGO_TARGET=...  cargo target of this machine, if it isn't the default one
# PGO_ZIG=2.17    link with cargo-zigbuild against this glibc version (Linux)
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
target=${PGO_TARGET:-$host}
gcc=${CC:-cc}
profdata=$(rustc --print sysroot)/lib/rustlib/$host/bin/llvm-profdata
[ -x "$profdata" ] || rustup component add llvm-tools

rm -rf "$work/rust" "$work/c" "$work/rust.profdata"
mkdir -p "$work/rust" "$work/c" "$(dirname "$out")"

gcov=
if $gcc --version 2>/dev/null | grep -q "Free Software Foundation"; then
  # libgcov itself needs libgcc after it: on arm64 its atomic operations are calls there.
  gcov="-Clink-arg=$($gcc -print-file-name=libgcov.a) -Clink-arg=$($gcc -print-file-name=libgcc.a)"
  export PGO_C_DIR="$work/c" PGO_CC="$gcc"
  if [ -n "${PGO_ZIG:-}" ]; then
    # Only Lua and mimalloc come from GCC, everything else from zig as in a normal zigbuild.
    export PGO_OTHER_CC="cargo-zigbuild zig cc -- -target ${target%%-*}-linux-gnu.$PGO_ZIG"
    export "CC_$(echo "$target" | tr - _)=$root/scripts/pgo/cc.sh"
    # A libgcov from a newer Linux calls this name for strtol, which older glibc doesn't have.
    # Only the training build contains libgcov.
    echo 'long strtol(const char *, char **, int);
      long __isoc23_strtol(const char *s, char **e, int b) { return strtol(s, e, b); }' |
      "$gcc" -O2 -fPIC -x c -c - -o "$work/c/strtol.o"
    gcov="$gcov -Clink-arg=$work/c/strtol.o"
  else
    export CC="$root/scripts/pgo/cc.sh"
  fi
fi

# --target keeps the flags away from build scripts and procedural macros. Both builds must
# use the same linker: it is part of the function names, and a profile with other names is
# silently ignored.
cargo_build=build
[ -z "${PGO_ZIG:-}" ] || cargo_build=zigbuild
build() { # MODE RUSTFLAGS
  PGO_MODE=$1 RUSTFLAGS="${RUSTFLAGS:-} $2" cargo "$cargo_build" --release --locked -p sgrinder \
    --target "$target${PGO_ZIG:+.$PGO_ZIG}" --target-dir "$work/$1"
}

echo "1/3 instrumented build"
build generate "-Cprofile-generate=$work/rust $gcov"

echo "2/3 training"
bin=$work/generate/$target/release/sgrinder
port=${PGO_PORT:-18099}
"$bin" target --listen "127.0.0.1:$port" >/dev/null &
server=$!
trap 'kill $server 2>/dev/null || true' EXIT
sleep 1
TARGET_URL=http://127.0.0.1:$port "$bin" run -q scripts/pgo/train.lua
kill $server
"$profdata" merge -o "$work/rust.profdata" "$work/rust"

echo "3/3 optimized build"
build use "-Cprofile-use=$work/rust.profdata"
cp "$work/use/$target/release/sgrinder" "$out"
echo "built $out"
