#!/bin/sh
# Recette de construction : sh build.sh <dossier de sortie> [avec-mermaid]
# Prerequis : Node 24, npm ci (package-lock.json), aucun plugin esbuild.
set -e
OUT="${1:-out}"
rm -rf "$OUT"
ALIAS="--alias:@excalidraw/mermaid-to-excalidraw=./src/mermaid-stub.js"
[ "$2" = "avec-mermaid" ] && ALIAS=""
./node_modules/.bin/esbuild src/entry.js \
  --bundle --format=esm --splitting --minify --target=es2022 \
  --conditions=production --define:process.env.NODE_ENV=\"production\" \
  --loader:.woff2=file --loader:.ttf=file \
  --entry-names=excalidraw --chunk-names=chunks/[name]-[hash] --asset-names=assets/[name]-[hash] \
  --outdir="$OUT" $ALIAS --metafile="$OUT/meta.json" --log-level=warning
