#!/bin/sh
set -eu

version="${1:?usage: build-cli.sh <version> <target> [out-dir]}"
target="${2:?usage: build-cli.sh <version> <target> [out-dir]}"
out="${3:-dist/cli}"
root="$(cd "$(dirname "$0")/../.." && pwd)"

mkdir -p "$out"
bun compile "$root/apps/cli/src/main.ts" \
  --minify \
  --target="bun-$target" \
  --define "PP_BUILD=\"$version\"" \
  --outfile "$out/pp-$target"
"$out/pp-$target" --version
gzip -9 -f "$out/pp-$target"
