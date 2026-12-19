import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * OSV-Scanner failed on 34 lockfile advisories. These floors are the patched
 * versions that clear those advisories. Every failure says WHAT broke, WHY it
 * matters, and HOW to fix it.
 */
const ROOT = resolve(__dirname, '../..');
const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
  packages: Record<string, { version?: string }>;
};

/** Compare dotted numeric versions. Pre-release tags are not used here. */
function gte(actual: string, minimum: string): boolean {
  const a = actual.split('.').map((part) => Number.parseInt(part, 10));
  const b = minimum.split('.').map((part) => Number.parseInt(part, 10));
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return true;
}

const FLOORS: { name: string; minimum: string; match?: (version: string) => boolean }[] = [
  { name: 'zod', minimum: '4.6.6' },
  { name: 'vite', minimum: '8.3.7' },
  { name: 'vitest', minimum: '5.0.3' },
  { name: '@vitest/mocker', minimum: '5.0.3' },
  { name: 'cross-spawn', minimum: '7.1.1' },
  { name: 'fast-uri', minimum: '3.1.9' },
  { name: 'glob', minimum: '14.0.6' },
  {
    name: 'minimatch',
    minimum: '11.0.10',
    match: (version) => version.startsWith('10.') || version.startsWith('11.'),
  },
  { name: 'semver', minimum: '6.3.2', match: (version) => version.startsWith('6.') },
  { name: 'semver', minimum: '7.8.6', match: (version) => version.startsWith('7.') },
  { name: 'serialize-javascript', minimum: '7.1.3' },
  { name: 'source-map-js', minimum: '1.2.2' },
  { name: 'terser', minimum: '5.51.3' },
  { name: 'undici', minimum: '8.12.2' },
];

describe('patched dependency floors', () => {
  it('keeps every previously vulnerable package at or above its patched version', () => {
    const failures: string[] = [];
    for (const floor of FLOORS) {
      const installs = Object.entries(lock.packages).filter(([path, meta]) => {
        const name = path.split('node_modules/').pop();
        if (name !== floor.name || !meta.version) return false;
        return floor.match ? floor.match(meta.version) : true;
      });
      expect(
        installs.length,
        `${floor.name} is missing from package-lock.json. ` +
          'WHY: the OSV gate scans the lockfile; a missing package means the floor cannot be checked. ' +
          'HOW: reinstall dependencies and commit package-lock.json.',
      ).toBeGreaterThan(0);
      for (const [path, meta] of installs) {
        const version = meta.version ?? '';
        if (!gte(version, floor.minimum)) {
          failures.push(`${path}@${version} is below ${floor.minimum}`);
        }
      }
    }
    expect(
      failures,
      'A previously vulnerable package fell below its patched floor. ' +
        'WHY: OSV-Scanner fails the Security Scan workflow on any remaining advisory. ' +
        'HOW: raise the direct dependency or the matching override in package.json, then npm install.',
    ).toEqual([]);
  });
});
