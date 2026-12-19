#!/usr/bin/env node
/**
 * Reduce scanner output to publishable fields and render job-summary tables.
 *
 * Raw Gitleaks / Semgrep reports can contain secret values or source snippets.
 * Only the reduced JSON is uploaded or written to the Actions summary.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function readJson(path) {
  const raw = readFileSync(path, 'utf8').trim();
  if (!raw) return null;
  return JSON.parse(raw);
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function text(value) {
  return value == null ? '' : String(value);
}

function lineNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Keep only rule, file, line and commit. Drop Secret, Match and every other field. */
export function reduceGitleaks(report) {
  return asArray(report).map((finding) => ({
    rule: text(finding.RuleID || finding.rule),
    file: text(finding.File || finding.file),
    line: lineNumber(finding.StartLine ?? finding.line),
    commit: text(finding.Commit || finding.commit),
  }));
}

export function reduceOsv(report) {
  const findings = [];
  for (const result of asArray(report?.results)) {
    const source = text(result?.source?.path);
    for (const pkg of asArray(result?.packages)) {
      const name = text(pkg?.package?.name);
      const version = text(pkg?.package?.version);
      for (const vuln of asArray(pkg?.vulnerabilities)) {
        findings.push({
          id: text(vuln.id),
          package: name,
          version,
          severity: text(vuln?.database_specific?.severity || vuln.severity || ''),
          source,
        });
      }
    }
  }
  return findings;
}

function normalizeSemgrepRule(checkId) {
  const id = text(checkId);
  const markers = [
    'javascript.',
    'typescript.',
    'yaml.',
    'bash.',
    'html.',
    'generic.',
    'json.',
    'python.',
  ];
  for (const marker of markers) {
    const index = id.indexOf(marker);
    if (index >= 0) return id.slice(index);
  }
  return id;
}

export function reduceSemgrep(report) {
  return asArray(report?.results).map((finding) => ({
    rule: normalizeSemgrepRule(finding.check_id || finding.rule),
    file: text(finding.path || finding.file),
    line: lineNumber(finding?.start?.line ?? finding.line),
    severity: text(finding?.extra?.severity || finding.severity),
  }));
}

export function assertNoSecretFields(findings) {
  const forbidden = ['Secret', 'secret', 'Match', 'match', 'Entropy', 'Fingerprint', 'lines'];
  for (const finding of findings) {
    for (const key of forbidden) {
      if (Object.prototype.hasOwnProperty.call(finding, key)) {
        throw new Error(`reduced finding still has forbidden field ${key}`);
      }
    }
  }
}

/**
 * Parse osv-scanner.toml well enough to require dated, reasoned ignores.
 * A missing file is allowed (no ignores).
 */
export function validateOsvIgnores(tomlText) {
  const errors = [];
  if (!tomlText || !tomlText.trim()) return errors;
  const uncommented = tomlText
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  const blocks = uncommented.split(/\[\[IgnoredVulns\]\]/i).slice(1);
  blocks.forEach((block, index) => {
    const body = block.split(/\[\[/)[0];
    const id = /^\s*id\s*=\s*"([^"]+)"/m.exec(body)?.[1];
    const until = /^\s*effectiveUntil\s*=\s*"?(\d{4}-\d{2}-\d{2})"?/m.exec(body)?.[1];
    const reason = /^\s*reason\s*=\s*"([^"]+)"/m.exec(body)?.[1];
    const label = id || `#${index + 1}`;
    if (!id) errors.push(`IgnoredVulns ${label} is missing id`);
    if (!until || !DATE_RE.test(until)) {
      errors.push(`IgnoredVulns ${label} needs effectiveUntil = "YYYY-MM-DD"`);
    }
    if (!reason || !reason.trim()) {
      errors.push(`IgnoredVulns ${label} needs a non-empty reason`);
    }
  });
  return errors;
}

function escapeCell(value) {
  return text(value).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function markdownTable(scanner, findings) {
  const rows = asArray(findings);
  if (scanner === 'gitleaks') {
    const header = '| Rule | File | Line | Commit |\n|---|---|---|---|';
    if (rows.length === 0) return `${header}\n| — | No findings | — | — |`;
    return [
      header,
      ...rows.map(
        (f) =>
          `| ${escapeCell(f.rule)} | ${escapeCell(f.file)} | ${escapeCell(f.line)} | ${escapeCell(f.commit)} |`,
      ),
    ].join('\n');
  }
  if (scanner === 'osv') {
    const header = '| ID | Package | Version | Severity | Source |\n|---|---|---|---|---|';
    if (rows.length === 0) return `${header}\n| — | No findings | — | — | — |`;
    return [
      header,
      ...rows.map(
        (f) =>
          `| ${escapeCell(f.id)} | ${escapeCell(f.package)} | ${escapeCell(f.version)} | ${escapeCell(f.severity)} | ${escapeCell(f.source)} |`,
      ),
    ].join('\n');
  }
  const header = '| Rule | File | Line | Severity |\n|---|---|---|---|';
  if (rows.length === 0) return `${header}\n| — | No findings | — | — |`;
  return [
    header,
    ...rows.map(
      (f) =>
        `| ${escapeCell(f.rule)} | ${escapeCell(f.file)} | ${escapeCell(f.line)} | ${escapeCell(f.severity)} |`,
    ),
  ].join('\n');
}

export function summaryMarkdown(scanner, findings, extra = '') {
  const title =
    scanner === 'gitleaks'
      ? 'Gitleaks Findings'
      : scanner === 'osv'
        ? 'OSV-Scanner Findings'
        : 'Semgrep Findings';
  const count = asArray(findings).length;
  const note =
    scanner === 'gitleaks'
      ? 'Published fields are limited to rule, file, line and commit. Secret values are discarded.'
      : 'Reduced findings only; raw scanner reports are discarded.';
  return [
    `## ${title}`,
    '',
    `${count} finding(s). ${note}`,
    extra,
    '',
    markdownTable(scanner, findings),
    '',
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function usage() {
  console.error(
    'Usage: node scripts/security/findings.mjs <reduce|summary|count|validate-osv> ...',
  );
  process.exit(2);
}

function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === 'reduce') {
    const [scanner, input, output] = args;
    if (!scanner || !input || !output) usage();
    const report = readJson(input);
    const reduced =
      scanner === 'gitleaks'
        ? reduceGitleaks(report)
        : scanner === 'osv'
          ? reduceOsv(report)
          : scanner === 'semgrep'
            ? reduceSemgrep(report)
            : null;
    if (!reduced) usage();
    assertNoSecretFields(reduced);
    writeJson(output, reduced);
    return;
  }
  if (cmd === 'summary') {
    const [scanner, input] = args;
    if (!scanner || !input) usage();
    const findings = asArray(readJson(input));
    process.stdout.write(summaryMarkdown(scanner, findings));
    return;
  }
  if (cmd === 'count') {
    const [input] = args;
    if (!input) usage();
    process.stdout.write(String(asArray(readJson(input)).length));
    return;
  }
  if (cmd === 'validate-osv') {
    const [input] = args;
    if (!input) usage();
    let textValue = '';
    try {
      textValue = readFileSync(input, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        return;
      }
      throw error;
    }
    const errors = validateOsvIgnores(textValue);
    if (errors.length > 0) {
      for (const error of errors) console.error(error);
      process.exit(1);
    }
    return;
  }
  usage();
}

const invokedDirectly =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main(process.argv.slice(2));
}
