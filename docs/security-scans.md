# Security scans

Witness runs three free, open-source scanners from [`.github/workflows/security-scan.yml`](../.github/workflows/security-scan.yml):

| Scanner | What it checks | Gate |
|---|---|---|
| [Gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 | Secrets in commits added by the pull request or push, including merge commits (`--remerge-diff`) | Fail on any finding |
| [OSV-Scanner](https://github.com/google/osv-scanner) 2.8.0 | Known vulnerabilities in committed lockfiles (`package-lock.json` and any other lockfile present) | Fail on any finding |
| [Semgrep](https://github.com/semgrep/semgrep) 1.190.0 CE | Community security rules for JavaScript, TypeScript, React, GitHub Actions, bash and related files | Fail on new findings versus the base revision; a manual dispatch fails on every finding |

The workflow runs on every pull request, every push to `main`, and `workflow_dispatch`. It does not use GitHub Advanced Security, `gitleaks-action`, `SEMGREP_APP_TOKEN`, or organisation secrets.

## Trust and redaction

- Gitleaks and OSV-Scanner are installed from pinned release binaries and verified against SHA-256 (`scripts/security/pins.env`).
- Gitleaks runs with `--redact`. The raw report is discarded. Published findings contain only **rule, file, line and commit**.
- On a pull request or push, Gitleaks reads `.gitleaks.toml` and `.gitleaksignore` from the **base** revision, so a change cannot hide its own leaks.
- OSV ignores live in [`osv-scanner.toml`](../osv-scanner.toml). Each `IgnoredVulns` entry must have `id`, `effectiveUntil` (`YYYY-MM-DD`) and `reason`.
- Semgrep uses the open-source CLI and a pinned commit of [semgrep-rules](https://github.com/semgrep/semgrep-rules). Metrics are off.

## Permissions and reporting

Scanner jobs run with `contents: read`. The `report` job has `checks: write` and publishes:

- job-summary tables
- reduced JSON artifacts (`gitleaks-findings`, `osv-scanner-findings`, `semgrep-findings`)
- check runs named `Gitleaks Findings`, `OSV-Scanner Findings` and `Semgrep Findings`

Existing CI (`ci.yml`) and Pages deploy (`deploy-pages.yml`) are unchanged.

## Local run

```bash
bash scripts/security/run-gitleaks.sh
bash scripts/security/run-osv-scanner.sh
bash scripts/security/run-semgrep.sh
```

Set `EVENT_NAME=workflow_dispatch` for a full-history / full-tree audit.
