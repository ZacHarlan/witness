#!/usr/bin/env bash
# Download the pinned Gitleaks release and verify it against SHA-256.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
# shellcheck disable=SC1091
source "$ROOT/scripts/security/pins.env"

DEST="${1:-${RUNNER_TEMP:-/tmp}/witness-security-bin}"
mkdir -p "$DEST"

arch="$(uname -m)"
case "$arch" in
  x86_64 | amd64)
    asset="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
    expected="$GITLEAKS_LINUX_X64_SHA256"
    ;;
  aarch64 | arm64)
    asset="gitleaks_${GITLEAKS_VERSION}_linux_arm64.tar.gz"
    expected="$GITLEAKS_LINUX_ARM64_SHA256"
    ;;
  *)
    echo "Unsupported architecture for Gitleaks: $arch" >&2
    exit 1
    ;;
esac

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
url="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/${asset}"
curl -fsSL -o "$tmpdir/$asset" "$url"
echo "${expected}  $tmpdir/$asset" | sha256sum -c - >&2
tar -xzf "$tmpdir/$asset" -C "$tmpdir" gitleaks
install -m 0755 "$tmpdir/gitleaks" "$DEST/gitleaks"
"$DEST/gitleaks" version | grep -qx "$GITLEAKS_VERSION"
echo "$DEST/gitleaks"
