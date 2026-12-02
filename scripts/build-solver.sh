#!/bin/sh
# Builds the fetch ladder's offline challenge solver (challenge/solve.mjs) into one binary with
# no permissions but two env names. Out: $AUTOBROWSE_SOLVER, default ~/.cache/autobrowse/solve.
# No Deno, no binary: the ladder runs without the `solve` rung.
set -eu
here=$(cd "$(dirname "$0")/../challenge" && pwd)
out=${AUTOBROWSE_SOLVER:-$HOME/.cache/autobrowse/solve}
mkdir -p "$(dirname "$out")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$here/package.json" "$here/deno.lock" "$here/solve.mjs" "$work/"
cd "$work"
deno install --frozen
# heap cap: a page that allocates forever dies, not the Mac
deno compile --frozen --no-prompt \
  --allow-env=WS_NO_BUFFER_UTIL,WS_NO_UTF_8_VALIDATE \
  --v8-flags=--max-old-space-size=256 \
  --output "$out" solve.mjs
echo "$out"
