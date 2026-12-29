#!/usr/bin/env bash
# Packages the Appwrite Functions into .tar.gz files for manual deployment
# (Appwrite Console > Functions > <name> > Deployments > Create deployment > Manual).
#
#   Entrypoint:     src/main.js
#   Build command:  npm ci --omit=dev
#
# Usage: scripts/package-function.sh [output-dir]   (default: dist-functions/)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FUNC_DIR="$ROOT/functions/nutrition-info"
OUT_DIR="${1:-$ROOT/dist-functions}"

# 1. Allowlist of food names, extracted from the frontend's food database so both stay in sync
node --input-type=module - "$ROOT/src/foodDatabase.ts" "$FUNC_DIR/src/foodNames.json" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const [source, target] = process.argv.slice(2);
const text = readFileSync(source, 'utf8');
const names = [...text.matchAll(/^\s*\{\s*name:\s*(['"])(.*?)\1/gm)].map((m) => m[2]);
const entries = (text.match(/^\s*\{\s*name:/gm) || []).length;
if (names.length === 0 || names.length !== entries) {
  console.error(`Extracted ${names.length} names from ${entries} food entries; check the regex in package-function.sh`);
  process.exit(1);
}
writeFileSync(target, JSON.stringify([...new Set(names)], null, 2) + '\n');
console.log(`foodNames.json: ${names.length} foods`);
JS

mkdir -p "$OUT_DIR"
for name in nutrition-info shared-day delete-account; do
  dir="$ROOT/functions/$name"
  archive="$OUT_DIR/$name.tar.gz"
  # 2. Lockfile so the Appwrite build installs exactly what was tested
  (cd "$dir" && npm install --package-lock-only --silent)
  # 3. Syntax check before shipping
  node --check "$dir/src/main.js"
  # 4. Archive (sources only; Appwrite runs the build command to install dependencies)
  tar -czf "$archive" -C "$dir" package.json package-lock.json src
  echo "Created $archive ($(du -h "$archive" | cut -f1))"
  tar -tzf "$archive"
done
