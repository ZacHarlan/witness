import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The security-scan workflow is the public gate for secrets, dependency
 * advisories and SAST. These checks keep it on free tooling, least privilege
 * and reduced findings. Every failure says WHAT broke, WHY it matters, and
 * HOW to fix it.
 */
const ROOT = resolve(__dirname, '../..');
const workflow = readFileSync(join(ROOT, '.github/workflows/security-scan.yml'), 'utf8');
const pins = readFileSync(join(ROOT, 'scripts/security/pins.env'), 'utf8');
const gitleaks = readFileSync(join(ROOT, 'scripts/security/run-gitleaks.sh'), 'utf8');
const osv = readFileSync(join(ROOT, 'scripts/security/run-osv-scanner.sh'), 'utf8');
const semgrep = readFileSync(join(ROOT, 'scripts/security/run-semgrep.sh'), 'utf8');
const publish = readFileSync(join(ROOT, 'scripts/security/publish-checks.sh'), 'utf8');

describe('security scan workflow', () => {
  it('runs on every pull request, every push to main, and manual dispatch', () => {
    expect(
      workflow,
      'security-scan.yml must trigger on pull_request, push to main, and workflow_dispatch. ' +
        'WHY: secrets and vulnerable lockfiles have to be checked before merge and after landing on main. ' +
        'HOW: restore those three `on:` triggers.',
    ).toMatch(/on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:/);
  });

  it('keeps scanner jobs at contents:read and gives only the report job checks:write', () => {
    expect(workflow).toMatch(/permissions:\n {2}contents: read/);
    for (const job of ['gitleaks', 'osv-scanner', 'semgrep']) {
      const block = new RegExp(`${job}:[\\s\\S]*?permissions:\\n {6}contents: read`);
      expect(
        workflow,
        `${job} must set permissions.contents: read. ` +
          'WHY: a scanner that can write checks or contents can hide or rewrite its own result. ' +
          'HOW: keep scanner jobs at contents: read.',
      ).toMatch(block);
    }
    expect(
      workflow,
      'The report job must request checks: write. ' +
        'WHY: check runs named Gitleaks/OSV-Scanner/Semgrep Findings are published from that job. ' +
        'HOW: set permissions.checks: write on `report` only.',
    ).toMatch(/report:[\s\S]*permissions:\n {6}contents: read\n {6}checks: write/);
  });

  it('uses free pinned tooling and never a paid action or token', () => {
    const forbidden = [
      'gitleaks/gitleaks-action',
      'SEMGREP_APP_TOKEN',
      'semgrep/semgrep-action',
      'github/codeql-action',
      'secrets.',
    ];
    for (const token of forbidden) {
      expect(
        workflow,
        `security-scan.yml must not use ${token}. ` +
          'WHY: this public repo uses free scanners only, with no org secrets or GitHub Advanced Security. ' +
          'HOW: install the pinned CLI binaries from scripts/security/.',
      ).not.toContain(token);
    }
    expect(pins).toContain('GITLEAKS_VERSION=8.30.1');
    expect(pins).toContain(
      'GITLEAKS_LINUX_X64_SHA256=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
    );
    expect(pins).toContain('OSV_SCANNER_VERSION=2.8.0');
    expect(pins).toContain(
      'OSV_SCANNER_LINUX_AMD64_SHA256=8ef2f8645e489d8801cfa658c6e7baca2a51e8972170a09e80bedd4ccb768494',
    );
    expect(pins).toContain('SEMGREP_VERSION=1.190.0');
  });

  it('redacts Gitleaks, scans added commits including merges, and reads config from base', () => {
    expect(gitleaks).toContain('--redact');
    expect(gitleaks).toContain('--remerge-diff');
    expect(gitleaks).toContain('git show "$BASE_SHA:.gitleaks.toml"');
    expect(gitleaks).toContain('git show "$BASE_SHA:.gitleaksignore"');
    expect(gitleaks).toContain('shred -u "$RAW"');
    expect(gitleaks).toContain('reduce gitleaks');
  });

  it('scans committed lockfiles and publishes the three findings check runs', () => {
    expect(osv).toContain('package-lock\\.json');
    expect(osv).toContain('validate-osv');
    expect(semgrep).toContain('--metrics=off');
    expect(semgrep).toContain('SEMGREP_RULES_DIR');
    expect(publish).toContain('Gitleaks Findings');
    expect(publish).toContain('OSV-Scanner Findings');
    expect(publish).toContain('Semgrep Findings');
    expect(workflow).toContain('Gitleaks Findings');
    expect(workflow).toContain('security-results/gitleaks-findings.json');
    expect(workflow).toContain('security-results/osv-scanner-findings.json');
    expect(workflow).toContain('security-results/semgrep-findings.json');
  });
});
