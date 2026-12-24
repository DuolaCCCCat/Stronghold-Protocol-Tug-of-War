#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)'; then
  echo '需要 Node.js 22 或更高版本 https://nodejs.org/' >&2
  exit 1
fi
node tools/bootstrap.mjs "$@"
exec node scripts/launch.mjs "$@"
