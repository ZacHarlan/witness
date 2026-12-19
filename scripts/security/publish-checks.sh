#!/usr/bin/env bash
# Publish reduced findings as check runs and a combined job summary.
# Requires checks:write. Scanner jobs stay at contents:read.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
RESULTS="${SECURITY_RESULTS_DIR:-$ROOT/security-results}"
HEAD_SHA="${HEAD_SHA:-${GITHUB_SHA:-}}"
REPO="${GITHUB_REPOSITORY:-}"
TOKEN="${GITHUB_TOKEN:-}"

if [[ -z "$HEAD_SHA" || -z "$REPO" || -z "$TOKEN" ]]; then
  echo "publish-checks.sh needs HEAD_SHA, GITHUB_REPOSITORY and GITHUB_TOKEN" >&2
  exit 1
fi

publish_one() {
  local scanner="$1" name="$2" file="$3" job_result="$4"
  local findings='[]'
  local conclusion='failure'
  local title="$name failed"
  local summary

  if [[ -f "$file" ]]; then
    findings="$(cat "$file")"
    local count
    count="$(node "$ROOT/scripts/security/findings.mjs" count "$file")"
    if [[ "$job_result" == "success" && "$count" == "0" ]]; then
      conclusion='success'
      title="$name passed"
    else
      conclusion='failure'
      title="$name found $count issue(s)"
    fi
    summary="$(node "$ROOT/scripts/security/findings.mjs" summary "$scanner" "$file")"
  else
    summary="## $name"$'\n\n'"The scanner job did not publish reduced findings (result: ${job_result})."
  fi

  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n' "$summary" >> "$GITHUB_STEP_SUMMARY"
  fi

  local payload
  payload="$(
    jq -n \
      --arg name "$name" \
      --arg head_sha "$HEAD_SHA" \
      --arg conclusion "$conclusion" \
      --arg title "$title" \
      --arg summary "$summary" \
      '{
        name: $name,
        head_sha: $head_sha,
        status: "completed",
        conclusion: $conclusion,
        output: { title: $title, summary: $summary }
      }'
  )"

  curl -fsSL \
    -X POST \
    -H "Accept: application/vnd.github+json" \
    -H "Authorization: Bearer ${TOKEN}" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "https://api.github.com/repos/${REPO}/check-runs" \
    -d "$payload" >/dev/null
}

failed=0
publish_one gitleaks "Gitleaks Findings" "$RESULTS/gitleaks-findings.json" "${GITLEAKS_RESULT:-failure}" || failed=1
publish_one osv "OSV-Scanner Findings" "$RESULTS/osv-scanner-findings.json" "${OSV_RESULT:-failure}" || failed=1
publish_one semgrep "Semgrep Findings" "$RESULTS/semgrep-findings.json" "${SEMGREP_RESULT:-failure}" || failed=1

if [[ "${GITLEAKS_RESULT:-}" != "success" || "${OSV_RESULT:-}" != "success" || "${SEMGREP_RESULT:-}" != "success" ]]; then
  failed=1
fi

exit "$failed"
