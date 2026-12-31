#!/usr/bin/env bash
# Every check for this repo. Exit 0 only when all of them pass.
# Used by you, by Claude's Stop hook and by CI, so keep them all here.
set -euo pipefail
cd "$(dirname "$0")"
step() { printf '\n==> %s\n' "$*"; }

# Same checks as .github/workflows/ci.yml, without the audit and packaging.
[ -d node_modules ] || { step "Install"; npm ci --ignore-scripts; }
step "Lint (manifest, CSP, HTML)"; npm run lint
step "Type-check";                 npm run typecheck
step "Build";                      npm run build
# Same tests as `npm test`, but with an explicit glob: on Node 21+ `node --test test/` no longer reads a folder.
step "Test";                       node --test test/*.test.mjs

printf '\nAll checks passed.\n'
