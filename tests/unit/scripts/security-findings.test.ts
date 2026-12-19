import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const CLI = join(ROOT, 'scripts/security/findings.mjs');

function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('security findings reduction', () => {
  it('keeps only rule, file, line and commit from Gitleaks output', () => {
    const dir = mkdtempSync(join(tmpdir(), 'witness-findings-'));
    const raw = join(dir, 'raw.json');
    const out = join(dir, 'reduced.json');
    writeFileSync(
      raw,
      JSON.stringify([
        {
          RuleID: 'generic-api-key',
          File: 'config.env',
          StartLine: 4,
          Commit: 'abc123',
          Secret: 'super-secret-value',
          Match: 'api_key=super-secret-value',
          Entropy: 4.2,
          Fingerprint: 'abc123:config.env:generic-api-key:4',
        },
      ]),
    );
    const reducedRun = runCli(['reduce', 'gitleaks', raw, out]);
    expect(reducedRun.status, reducedRun.stderr).toBe(0);
    const reduced = JSON.parse(readFileSync(out, 'utf8')) as unknown;
    expect(reduced).toEqual([
      { rule: 'generic-api-key', file: 'config.env', line: 4, commit: 'abc123' },
    ]);
    expect(readFileSync(out, 'utf8')).not.toContain('super-secret-value');
    expect(readFileSync(out, 'utf8')).not.toContain('Secret');
  });

  it('reduces OSV and Semgrep reports without source snippets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'witness-findings-'));
    const osvRaw = join(dir, 'osv.json');
    const osvOut = join(dir, 'osv-reduced.json');
    writeFileSync(
      osvRaw,
      JSON.stringify({
        results: [
          {
            source: { path: 'package-lock.json' },
            packages: [
              {
                package: { name: 'zod', version: '4.6.5' },
                vulnerabilities: [
                  { id: 'GHSA-mrhx-c7xc-m3w5', database_specific: { severity: 'HIGH' } },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect(runCli(['reduce', 'osv', osvRaw, osvOut]).status).toBe(0);
    expect(JSON.parse(readFileSync(osvOut, 'utf8'))).toEqual([
      {
        id: 'GHSA-mrhx-c7xc-m3w5',
        package: 'zod',
        version: '4.6.5',
        severity: 'HIGH',
        source: 'package-lock.json',
      },
    ]);

    const semgrepRaw = join(dir, 'semgrep.json');
    const semgrepOut = join(dir, 'semgrep-reduced.json');
    writeFileSync(
      semgrepRaw,
      JSON.stringify({
        results: [
          {
            check_id:
              'tmp.witness-security-bin.semgrep-rules.javascript.lang.security.audit.detect-non-literal-regexp',
            path: 'src/app.ts',
            start: { line: 12 },
            extra: { severity: 'WARNING', lines: 'const secret = process.env.TOKEN' },
          },
        ],
      }),
    );
    expect(runCli(['reduce', 'semgrep', semgrepRaw, semgrepOut]).status).toBe(0);
    const semgrep = readFileSync(semgrepOut, 'utf8');
    expect(JSON.parse(semgrep)).toEqual([
      {
        rule: 'javascript.lang.security.audit.detect-non-literal-regexp',
        file: 'src/app.ts',
        line: 12,
        severity: 'WARNING',
      },
    ]);
    expect(semgrep).not.toContain('process.env.TOKEN');
  });

  it('requires dated, reasoned OSV ignores and accepts the committed config', () => {
    expect(runCli(['validate-osv', join(ROOT, 'osv-scanner.toml')]).status).toBe(0);

    const dir = mkdtempSync(join(tmpdir(), 'witness-osv-'));
    const missingDate = join(dir, 'missing-date.toml');
    writeFileSync(
      missingDate,
      '[[IgnoredVulns]]\nid = "GHSA-xxxx-xxxx-xxxx"\nreason = "missing a date"\n',
    );
    const missing = runCli(['validate-osv', missingDate]);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('effectiveUntil');

    const valid = join(dir, 'valid.toml');
    writeFileSync(
      valid,
      '[[IgnoredVulns]]\nid = "GHSA-xxxx-xxxx-xxxx"\neffectiveUntil = "2027-03-31"\nreason = "Temporary exception while the upgrade lands."\n',
    );
    expect(runCli(['validate-osv', valid]).status).toBe(0);
  });

  it('writes a findings table that never includes a secret value', () => {
    const dir = mkdtempSync(join(tmpdir(), 'witness-findings-'));
    const reduced = join(dir, 'reduced.json');
    writeFileSync(
      reduced,
      JSON.stringify([{ rule: 'generic-api-key', file: 'a.ts', line: 1, commit: 'def' }]),
    );
    const summary = runCli(['summary', 'gitleaks', reduced]);
    expect(summary.status, summary.stderr).toBe(0);
    expect(summary.stdout).toContain('| Rule | File | Line | Commit |');
    expect(summary.stdout).toContain('generic-api-key');
    expect(summary.stdout).toContain('Secret values are discarded');
  });
});
