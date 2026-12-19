#!/usr/bin/env bash
# Download the pinned OSV-Scanner release and verify it against SHA-256.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
# shellcheck disable=SC1091
source "$ROOT/scripts/security/pins.env"

DEST="${1:-${RUNNER_TEMP:-/tmp}/witness-security-bin}"
mkdir -p "$DEST"

arch="$(uname -m)"
case "$arch" in
  x86_64 | amd64)
    asset="osv-scanner_linux_amd64"
    expected="$OSV_SCANNER_LINUX_AMD64_SHA256"
    ;;
  aarch64 | arm64)
    asset="osv-scanner_linux_arm64"
    expected="$OSV_SCANNER_LINUX_ARM64_SHA256"
    ;;
  *)
    echo "Unsupported architecture for OSV-Scanner: $arch" >&2
    exit 1
    ;;
esac

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
url="https://github.com/google/osv-scanner/releases/download/v${OSV_SCANNER_VERSION}/${asset}"
curl -fsSL -o "$tmpdir/osv-scanner" "$url"
echo "${expected}  $tmpdir/osv-scanner" | sha256sum -c - >&2
install -m 0755 "$tmpdir/osv-scanner" "$DEST/osv-scanner"
"$DEST/osv-scanner" --version | grep -q "$OSV_SCANNER_VERSION"
echo "$DEST/osv-scanner"
