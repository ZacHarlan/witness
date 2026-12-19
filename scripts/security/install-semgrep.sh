#!/usr/bin/env bash
# Install the pinned open-source Semgrep CLI and the pinned community rules.
# No Semgrep account, App token or paid rules are used.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
# shellcheck disable=SC1091
source "$ROOT/scripts/security/pins.env"

DEST="${1:-${RUNNER_TEMP:-/tmp}/witness-security-bin}"
mkdir -p "$DEST"

python3 -m pip install --disable-pip-version-check --quiet "semgrep==${SEMGREP_VERSION}"
semgrep_bin="$(command -v semgrep || true)"
if [[ -z "$semgrep_bin" && -x "$HOME/.local/bin/semgrep" ]]; then
  semgrep_bin="$HOME/.local/bin/semgrep"
fi
if [[ -z "$semgrep_bin" ]]; then
  echo "semgrep CLI not found after pip install" >&2
  exit 1
fi
"$semgrep_bin" --version | grep -qx "$SEMGREP_VERSION"

rules_dir="$DEST/semgrep-rules"
tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
curl -fsSL -o "$tmpdir/rules.tar.gz" \
  "https://github.com/semgrep/semgrep-rules/archive/${SEMGREP_RULES_SHA}.tar.gz"
mkdir -p "$rules_dir"
tar -xzf "$tmpdir/rules.tar.gz" -C "$rules_dir" --strip-components=1
test -d "$rules_dir/javascript/lang/security"
test -d "$rules_dir/typescript/lang/security"

printf '%s\n' "$semgrep_bin" > "$DEST/semgrep.path"
printf '%s\n' "$rules_dir" > "$DEST/semgrep-rules.path"
echo "$semgrep_bin"
