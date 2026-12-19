#!/usr/bin/env bash
# Run the free Semgrep CLI with pinned community security rules. No token.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

DEST="${RUNNER_TEMP:-/tmp}/witness-security-bin"
if [[ -z "${SEMGREP_BIN:-}" || -z "${SEMGREP_RULES_DIR:-}" ]]; then
  bash "$ROOT/scripts/security/install-semgrep.sh" "$DEST" >/dev/null
  SEMGREP_BIN="$(cat "$DEST/semgrep.path")"
  SEMGREP_RULES_DIR="$(cat "$DEST/semgrep-rules.path")"
fi

OUT_DIR="${SECURITY_RESULTS_DIR:-$ROOT/security-results}"
mkdir -p "$OUT_DIR"
REDUCED="$OUT_DIR/semgrep-findings.json"

WORKDIR="$(mktemp -d)"
RAW="$WORKDIR/semgrep-raw.json"
trap 'rm -rf "$WORKDIR"' EXIT

# Security rules only: language, browser, React, GitHub Actions, bash and secrets.
configs=()
while IFS= read -r dir; do
  configs+=(--config "$dir")
done < <(
  find "$SEMGREP_RULES_DIR/javascript" "$SEMGREP_RULES_DIR/typescript" \
    "$SEMGREP_RULES_DIR/yaml" "$SEMGREP_RULES_DIR/bash" "$SEMGREP_RULES_DIR/html" \
    "$SEMGREP_RULES_DIR/generic" -type d -name security | sort
)

baseline_args=()
EVENT_NAME="${EVENT_NAME:-workflow_dispatch}"
BASE_SHA="${BASE_SHA:-}"
ZERO="0000000000000000000000000000000000000000"
# Pull requests and pushes fail on findings introduced since the base revision.
# A manual dispatch scans the whole tree and fails on every finding.
if [[ "$EVENT_NAME" != "workflow_dispatch" && -n "$BASE_SHA" && "$BASE_SHA" != "$ZERO" ]]; then
  git fetch --no-tags origin "$BASE_SHA" >/dev/null 2>&1 || true
  git cat-file -e "${BASE_SHA}^{commit}"
  baseline_args=(--baseline-commit "$BASE_SHA")
fi

set +e
"$SEMGREP_BIN" scan \
  --metrics=off \
  --error \
  --json \
  --output "$RAW" \
  "${configs[@]}" \
  "${baseline_args[@]}" \
  --exclude node_modules \
  --exclude dist \
  --exclude public/art \
  --exclude coverage \
  .
status=$?
set -e

if [[ ! -f "$RAW" ]]; then
  echo '{"results":[]}' > "$RAW"
fi

node "$ROOT/scripts/security/findings.mjs" reduce semgrep "$RAW" "$REDUCED"
rm -f "$RAW"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  extra=""
  if (( ${#baseline_args[@]} > 0 )); then
    extra="Baseline commit: ${BASE_SHA}. Pre-existing findings are omitted from this gate."
  fi
  node "$ROOT/scripts/security/findings.mjs" summary semgrep "$REDUCED" >> "$GITHUB_STEP_SUMMARY"
  if [[ -n "$extra" ]]; then
    printf '\n%s\n' "$extra" >> "$GITHUB_STEP_SUMMARY"
  fi
fi

count="$(node "$ROOT/scripts/security/findings.mjs" count "$REDUCED")"
echo "Semgrep reduced findings: $count"

if (( status > 1 )); then
  echo "Semgrep failed with exit $status" >&2
  exit "$status"
fi
if (( count > 0 || status == 1 )); then
  echo "Semgrep found issues." >&2
  exit 1
fi
