#!/usr/bin/env bash
# Scan committed dependency lockfiles with the pinned OSV-Scanner binary.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

BIN="${OSV_SCANNER_BIN:-}"
if [[ -z "$BIN" ]]; then
  BIN="$(bash "$ROOT/scripts/security/install-osv-scanner.sh")"
fi

OUT_DIR="${SECURITY_RESULTS_DIR:-$ROOT/security-results}"
mkdir -p "$OUT_DIR"
REDUCED="$OUT_DIR/osv-scanner-findings.json"

if [[ -f "$ROOT/osv-scanner.toml" ]]; then
  node "$ROOT/scripts/security/findings.mjs" validate-osv "$ROOT/osv-scanner.toml"
fi

mapfile -t lockfiles < <(
  git ls-files | grep -E '(^|/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|Cargo\.lock|go\.mod|poetry\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|packages\.lock\.json|gradle\.lockfile)$' || true
)

if (( ${#lockfiles[@]} == 0 )); then
  echo "No committed dependency lockfiles found." >&2
  exit 1
fi

WORKDIR="$(mktemp -d)"
RAW="$WORKDIR/osv-raw.json"
trap 'rm -rf "$WORKDIR"' EXIT

args=(scan source --format json --output-file "$RAW" --verbosity warn)
if [[ -f "$ROOT/osv-scanner.toml" ]]; then
  args+=(--config "$ROOT/osv-scanner.toml")
fi
for lock in "${lockfiles[@]}"; do
  args+=(-L "$lock")
done

set +e
"$BIN" "${args[@]}"
status=$?
set -e

if [[ ! -f "$RAW" ]]; then
  echo '{"results":[]}' > "$RAW"
fi

node "$ROOT/scripts/security/findings.mjs" reduce osv "$RAW" "$REDUCED"
rm -f "$RAW"

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  node "$ROOT/scripts/security/findings.mjs" summary osv "$REDUCED" >> "$GITHUB_STEP_SUMMARY"
fi

count="$(node "$ROOT/scripts/security/findings.mjs" count "$REDUCED")"
echo "OSV-Scanner reduced findings: $count"
echo "Scanned lockfiles: ${lockfiles[*]}"

if (( status > 1 )); then
  echo "OSV-Scanner failed with exit $status" >&2
  exit "$status"
fi
if (( count > 0 || status == 1 )); then
  echo "OSV-Scanner found vulnerable dependencies." >&2
  exit 1
fi
