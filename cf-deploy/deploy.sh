#!/usr/bin/env bash
# Deploy the soundboard to Cloudflare Workers (Static Assets).
#
# Repopulates ./public from the latest canonical deploy zip in ../deploy/, then
# runs `wrangler deploy`. Per the project standing rule, build/refresh that zip
# (deploy/soundboard-zero-vX.Y.Z.zip) after any runtime-file change BEFORE
# running this, so what ships matches the versioned artifact.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"

ZIP="$(ls -1 "$ROOT"/deploy/soundboard-zero-v*.zip 2>/dev/null | sort -V | tail -1 || true)"
if [ -z "${ZIP:-}" ]; then
  echo "error: no deploy/soundboard-zero-v*.zip found in $ROOT/deploy/" >&2
  exit 1
fi

echo "Artifact: $ZIP"
rm -rf public
mkdir -p public
unzip -q -o "$ZIP" -d public
printf '.DS_Store\n**/.DS_Store\n' > public/.assetsignore

npx wrangler deploy
