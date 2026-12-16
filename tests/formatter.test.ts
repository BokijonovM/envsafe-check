import { describe, expect, it } from 'vitest';
import { formatJson } from '../src/formatter/json.js';
import { formatTerminal } from '../src/formatter/terminal.js';
import type { CheckResult, Issue } from '../src/types.js';

const at = (file: string, ...lines: number[]) => lines.map((line) => ({ file, line }));

function result(issues: Issue[] = [], notices: CheckResult['notices'] = []): CheckResult {
  return {
    summary: { references: 24, defined: 1, issues: issues.length },
    filesScanned: 3,
    exampleFile: '.env.example',
    localFiles: ['.env', '.env.local'],
    issues,
    notices,
  };
}

const plain = { version: '1.2.3', color: false, strict: false };
const unused: Issue = { type: 'unused', name: 'OLD', locations: at('.env.example', 1) };

describe('formatTerminal', () => {
  it('renders every section', () => {
    const output = formatTerminal(
      result([
        { type: 'missing-from-example', name: 'DATABASE_URL', locations: at('a.ts', 3, 9) },
        { type: 'missing-from-example', name: 'KEY', locations: at('b.ts', 1) },
        unused,
        { type: 'missing-from-local', name: 'KEY', locations: at('b.ts', 1) },
        { type: 'empty-value', name: 'EMPTY', locations: at('.env', 2) },
        { type: 'duplicate', name: 'TWICE', locations: at('.env', 4, 7) },
      ]),
      plain,
    );
    expect(output).toBe(`
  envsafe-check v1.2.3

  Scanning project...

  ✓ Found 24 environment references in 3 files
  ✓ Found 1 defined variable

  Issues found:

  ✗ Missing from .env.example

    DATABASE_URL  a.ts:3 (+1 more)
    KEY           b.ts:1

  ⚠ Unused variables

    OLD  .env.example:1

  ⚠ Missing from .env and .env.local

    KEY  b.ts:1

  ⚠ Empty values

    EMPTY  .env:2

  ⚠ Duplicate definitions

    TWICE  .env, lines 4, 7

  ──────────────────────────────

  6 issues found.

  Run with --json for machine-readable output.

`);
  });

  it('renders a clean result', () => {
    const output = formatTerminal(result(), plain);
    expect(output).toContain('No issues found.');
    expect(output).not.toContain('Issues found:');
  });

  it('explains why unused variables alone pass, unless strict', () => {
    expect(formatTerminal(result([unused]), plain)).toContain('Use --strict');
    expect(formatTerminal(result([unused]), { ...plain, strict: true })).not.toContain('--strict');
  });

  it('limits long location lists in notices', () => {
    const notice = {
      type: 'dynamic-access' as const,
      message: 'Dynamic:',
      locations: at('a.ts', 1, 2, 3, 4, 5, 6, 7),
    };
    const output = formatTerminal(result([], [notice]), plain);
    expect(output).toContain('a.ts:5\n    …and 2 more');
    expect(output).not.toContain('a.ts:6');
  });

  it('adds colors only when enabled and strips control characters from names', () => {
    const hostile: Issue = { ...unused, name: 'A\u001b[31m' };
    expect(formatTerminal(result([hostile]), plain)).not.toContain('\u001b');
    expect(formatTerminal(result([hostile]), { ...plain, color: true })).toContain('\u001b[33m⚠');
  });
});

describe('formatJson', () => {
  it('matches the documented shape', () => {
    expect(JSON.parse(formatJson(result([unused]), '1.2.3'))).toEqual({
      version: '1.2.3',
      summary: { references: 24, defined: 1, issues: 1 },
      issues: [{ type: 'unused', name: 'OLD', locations: [{ file: '.env.example', line: 1 }] }],
      notices: [],
    });
  });
});
