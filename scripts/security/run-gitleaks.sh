#!/usr/bin/env bash
# Scan commits added by the pull request or push. Raw reports are discarded.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

BIN="${GITLEAKS_BIN:-}"
if [[ -z "$BIN" ]]; then
  BIN="$(bash "$ROOT/scripts/security/install-gitleaks.sh")"
fi

OUT_DIR="${SECURITY_RESULTS_DIR:-$ROOT/security-results}"
mkdir -p "$OUT_DIR"
REDUCED="$OUT_DIR/gitleaks-findings.json"

WORKDIR="$(mktemp -d)"
RAW="$WORKDIR/gitleaks-raw.json"
TRUST="$WORKDIR/trust"
mkdir -p "$TRUST"

discard_raw() {
  if [[ -f "$RAW" ]]; then
    if command -v shred >/dev/null 2>&1; then
      shred -u "$RAW" || rm -f "$RAW"
    else
      rm -f "$RAW"
    fi
  fi
  rm -rf "$WORKDIR"
}
trap discard_raw EXIT

EVENT_NAME="${EVENT_NAME:-workflow_dispatch}"
BASE_SHA="${BASE_SHA:-}"
HEAD_SHA="${HEAD_SHA:-$(git rev-parse HEAD)}"
ZERO="0000000000000000000000000000000000000000"

if [[ -n "$BASE_SHA" && "$BASE_SHA" != "$ZERO" ]]; then
  git fetch --no-tags origin "$BASE_SHA" >/dev/null 2>&1 || git fetch --no-tags origin "$BASE_SHA"
fi
if [[ -n "$HEAD_SHA" ]]; then
  git fetch --no-tags origin "$HEAD_SHA" >/dev/null 2>&1 || true
fi

write_default_config() {
  cat > "$TRUST/.gitleaks.toml" <<'EOF'
title = "Witness"
[extend]
useDefault = true
EOF
  : > "$TRUST/.gitleaksignore"
}

# Prefer config from the trusted base revision so a change cannot hide itself.
if [[ "$EVENT_NAME" != "workflow_dispatch" && -n "$BASE_SHA" && "$BASE_SHA" != "$ZERO" ]]; then
  git cat-file -e "${BASE_SHA}^{commit}"
  if git cat-file -e "$BASE_SHA:.gitleaks.toml" 2>/dev/null; then
    git show "$BASE_SHA:.gitleaks.toml" > "$TRUST/.gitleaks.toml"
  else
    write_default_config
  fi
  if git cat-file -e "$BASE_SHA:.gitleaksignore" 2>/dev/null; then
    git show "$BASE_SHA:.gitleaksignore" > "$TRUST/.gitleaksignore"
  else
    : > "$TRUST/.gitleaksignore"
  fi
else
  if [[ -f "$ROOT/.gitleaks.toml" ]]; then
    cp "$ROOT/.gitleaks.toml" "$TRUST/.gitleaks.toml"
  else
    write_default_config
  fi
  if [[ -f "$ROOT/.gitleaksignore" ]]; then
    cp "$ROOT/.gitleaksignore" "$TRUST/.gitleaksignore"
  else
    : > "$TRUST/.gitleaksignore"
  fi
fi

log_opts=""
if [[ "$EVENT_NAME" == "workflow_dispatch" ]]; then
  log_opts="--remerge-diff"
elif [[ -z "$BASE_SHA" || "$BASE_SHA" == "$ZERO" ]]; then
  log_opts="--remerge-diff ${HEAD_SHA}~1..${HEAD_SHA}"
else
  log_opts="--remerge-diff ${BASE_SHA}..${HEAD_SHA}"
fi

set +e
"$BIN" git \
  --redact \
  --no-banner \
  --no-color \
  --log-level warn \
  --report-format json \
  --report-path "$RAW" \
  --config "$TRUST/.gitleaks.toml" \
  --gitleaks-ignore-path "$TRUST" \
  --log-opts="$log_opts" \
  --exit-code 1 \
  "$ROOT"
status=$?
set -e

if [[ ! -f "$RAW" ]]; then
  echo '[]' > "$RAW"
fi

node "$ROOT/scripts/security/findings.mjs" reduce gitleaks "$RAW" "$REDUCED"
discard_raw
trap - EXIT

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  node "$ROOT/scripts/security/findings.mjs" summary gitleaks "$REDUCED" >> "$GITHUB_STEP_SUMMARY"
fi

count="$(node "$ROOT/scripts/security/findings.mjs" count "$REDUCED")"
echo "Gitleaks reduced findings: $count"

if (( status > 1 )); then
  echo "Gitleaks failed with exit $status" >&2
  exit "$status"
fi
if (( count > 0 || status == 1 )); then
  echo "Gitleaks found secrets in the scanned commits." >&2
  exit 1
fi
