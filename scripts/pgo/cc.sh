#!/bin/sh
# C compiler wrapper for scripts/build-pgo.sh: profile-guided optimization for the C code
# that runs on every request (Lua and mimalloc). Everything else is compiled as usual.
#
# PGO_MODE=generate|use, PGO_C_DIR=directory for the profiles, PGO_OTHER_CC=compiler command
# for everything else, if it is not PGO_CC.
src=
for arg in "$@"; do
  case $arg in *.c) src=$arg ;; esac
done
case $src in
  *lua-src*) name=lua-$(basename "$src" .c) ;;
  *mimalloc*) name=mimalloc-$(basename "$src" .c) ;;
  *) exec ${PGO_OTHER_CC:-${PGO_CC:-cc}} "$@" ;;
esac
# --target is for Clang, which the build expects behind zig. GCC only builds for its own machine.
for arg in "$@"; do
  shift
  case $arg in --target=*) ;; *) set -- "$@" "$arg" ;; esac
done
if [ "$PGO_MODE" = generate ]; then
  # GCC names profiles after the object file, whose path contains a hash that differs
  # between the two builds. A directory per source file makes them easy to find again.
  exec "${PGO_CC:-cc}" "$@" -fprofile-generate -fprofile-update=atomic "-fprofile-dir=$PGO_C_DIR/$name"
fi
profile=$(find "$PGO_C_DIR/$name" -name '*.gcda' 2>/dev/null | head -n 1)
[ -n "$profile" ] && set -- "$@" "-fprofile-use=$profile" -fprofile-correction
exec "${PGO_CC:-cc}" "$@"
