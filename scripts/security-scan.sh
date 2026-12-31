#!/usr/bin/env bash
# Fails if tracked files show known PolinRider traits or include secrets.
# A clean result is not proof the repo is safe; it only covers these checks.
set -u
cd "$(git rev-parse --show-toplevel)" || exit 1
fail=0
report() { [ -n "$2" ] && { echo "FAIL: $1"; echo "$2"; fail=1; }; }
skip=':(exclude)scripts/security-scan.sh'

report 'loader marker strings' \
  "$(git grep -nIF -e 'rmcej%otb%' -e '_$_1e42' -e 'Cot%3t=shtP' -e "global['_V']" -- . "$skip" | cut -c1-200)"
report 'editor task that runs on folder open' \
  "$(git grep -lI 'folderOpen' -- '*.json' '*.code-workspace')"
report 'dropper scripts' "$(git ls-files | grep -E '(^|/)(temp_auto_push|config)\.bat$')"
report 'code hidden behind a long run of spaces' \
  "$(git grep -nIE '[^[:space:]][[:space:]]{150,}[^[:space:]]' -- '*.js' '*.cjs' '*.mjs' '*.ts' '*.tsx' '*.json' | cut -c1-120)"
report 'very long lines in code' \
  "$(git ls-files -- '*.js' '*.cjs' '*.mjs' '*.ts' '*.tsx' | while IFS= read -r f; do [ -f "$f" ] && awk -v f="$f" 'length>2000{print f; exit}' "$f"; done)"
report 'suspicious package.json script' \
  "$(git grep -nE '"[^"]+": *"[^"]*(node (init|api\.js)|curl [^"]*\| *(ba)?sh)' -- '*package.json')"
report 'environment or key files tracked' \
  "$(git ls-files | grep -E '(^|/)([^/]*\.env(\.[^/]*)?|[^/]*\.(pem|key|p12|pfx))$' | grep -v '\.example$')"

[ "$fail" = 0 ] && echo 'security scan: no findings'
exit "$fail"
