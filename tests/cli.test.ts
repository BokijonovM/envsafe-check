import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createProject } from './helpers.js';

// These tests run the compiled CLI; `npm test` builds it first.
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../example', import.meta.url));
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string };

function run(cwd: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
  });
  return { status, stdout, stderr };
}

function issuesOf(cwd: string, ...args: string[]): string[] {
  const { issues } = JSON.parse(run(cwd, '--json', ...args).stdout) as {
    issues: { type: string; name: string }[];
  };
  return issues.map((issue) => `${issue.type}:${issue.name}`);
}

function noticesOf(cwd: string): string[] {
  const { notices } = JSON.parse(run(cwd, '--json').stdout) as { notices: { type: string }[] };
  return notices.map((notice) => notice.type);
}

const clean = {
  'src/index.ts': 'process.env.API_URL',
  '.env.example': 'API_URL=',
  '.env.local': 'API_URL=http://localhost',
};

describe('information flags', () => {
  it.each(['--help', '-h'])('%s prints usage', (flag) => {
    const { status, stdout, stderr } = run(createProject({}), flag);
    expect(status).toBe(0);
    expect(stdout).toContain('Usage: envsafe-check');
    expect(stderr).toBe('');
  });

  it.each(['--version', '-v'])('%s prints the package version', (flag) => {
    expect(run(createProject({}), flag)).toEqual({ status: 0, stdout: `${version}\n`, stderr: '' });
  });
});

describe('exit codes', () => {
  it('exits 0 without issues', () => {
    const { status, stdout } = run(createProject(clean));
    expect(status).toBe(0);
    expect(stdout).toContain('No issues found.');
  });

  it('exits 1 when issues are found', () => {
    const root = createProject({ ...clean, 'b.ts': 'process.env.NEW_KEY' });
    const { status, stdout } = run(root);
    expect(status).toBe(1);
    expect(stdout).toContain('Missing from .env.example');
    expect(stdout).toContain('NEW_KEY');
  });

  it('fails on unused variables only with --strict', () => {
    const root = createProject({
      ...clean,
      '.env.example': 'API_URL=\nOLD=',
      '.env.local': 'API_URL=x\nOLD=x',
    });
    expect(run(root).status).toBe(0);
    expect(run(root, '--strict').status).toBe(1);
    expect(run(root, '--strict', '--json').status).toBe(1);
  });

  it.each([
    [['--nope'], "Unknown option '--nope'."],
    [['extra'], "Unexpected argument 'extra'."],
    [['--env'], "Option '--env <value>' argument missing."],
    [['--env', 'nope.env'], 'Environment file not found: nope.env'],
    [['--example', 'nope.env'], 'Environment file not found: nope.env'],
  ])('exits 2 for %j', (args, message) => {
    const { status, stdout, stderr } = run(createProject(clean), ...args);
    expect(status).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).toContain(message);
  });
});

describe('environment files', () => {
  it('reports every reference when .env.example is missing', () => {
    const root = createProject({ 'a.ts': 'process.env.A', '.env': 'A=1' });
    expect(issuesOf(root)).toEqual(['missing-from-example:A']);
    expect(noticesOf(root)).toEqual(['no-example-file']);
  });

  it('skips local checks when there is no local file, as in CI', () => {
    const root = createProject({ 'a.ts': 'process.env.A', '.env.example': 'A=' });
    expect(run(root).status).toBe(0);
    expect(noticesOf(root)).toEqual(['no-local-file']);
  });

  it('handles empty environment files', () => {
    const root = createProject({ 'a.ts': 'process.env.A', '.env.example': '', '.env.local': '' });
    expect(issuesOf(root)).toEqual(['missing-from-example:A', 'missing-from-local:A']);
  });

  it('handles an empty project', () => {
    expect(run(createProject({})).status).toBe(0);
  });

  it('ignores a directory named .env', () => {
    const root = createProject({ 'a.ts': 'process.env.A', '.env.example': 'A=' });
    mkdirSync(join(root, '.env'));
    expect(run(root).status).toBe(0);
  });

  it('uses custom paths instead of the defaults', () => {
    const root = createProject({
      ...clean,
      'config/example.env': 'API_URL=\nREGION=',
      '.env.production': 'API_URL=x',
    });
    expect(
      issuesOf(root, '--example', 'config/example.env', '--env', '.env.production'),
    ).toEqual(['unused:REGION', 'missing-from-local:REGION']);
  });

  it('layers repeated --env files', () => {
    const root = createProject({
      'a.ts': 'process.env.A + process.env.B',
      '.env.example': 'A=\nB=',
      'base.env': 'A=1\nB=',
      'prod.env': 'B=1',
    });
    expect(issuesOf(root, '--env', 'base.env')).toEqual(['empty-value:B']);
    expect(issuesOf(root, '--env', 'base.env', '--env', 'prod.env')).toEqual([]);
  });
});

describe('output', () => {
  it('reports dynamic access as information, not as an issue', () => {
    const root = createProject({ ...clean, 'b.ts': 'process.env[name]' });
    const { status, stdout } = run(root);
    expect(status).toBe(0);
    expect(stdout).toContain('Dynamic access');
    expect(stdout).toContain('b.ts:1');
  });

  it('prints valid JSON and nothing else with --json', () => {
    const root = createProject({ 'a.ts': '\nprocess.env.A', '.env.example': '' });
    const { stdout, stderr } = run(root, '--json');
    expect(stderr).toBe('');
    expect(JSON.parse(stdout)).toEqual({
      version,
      summary: { references: 1, defined: 0, issues: 1 },
      issues: [
        { type: 'missing-from-example', name: 'A', locations: [{ file: 'a.ts', line: 2 }] },
      ],
      notices: [expect.objectContaining({ type: 'no-local-file' })],
    });
  });

  it('has no colors when piped', () => {
    expect(run(createProject(clean)).stdout).not.toContain('\u001b');
  });

  it('never prints values', () => {
    const secret = 'sup3r-s3cret';
    const root = createProject({
      'a.ts': `process.env.A || "${secret}"; process.env["B"]; process.env[k + "${secret}"]`,
      '.env.example': `OLD=${secret}\nOLD=${secret}`,
      '.env': `A="${secret}\n${secret}"\nEMPTY=\nX=${secret}\nX=${secret}`,
    });
    for (const args of [[], ['--json'], ['--strict']]) {
      const { status, stdout, stderr } = run(root, ...args);
      expect(status).toBe(1);
      expect(stdout + stderr).not.toContain(secret);
    }
  });

  it('finds every kind of issue in the bundled example project', () => {
    const kinds = new Set(issuesOf(EXAMPLE).map((issue) => issue.split(':')[0]));
    expect([...kinds].sort()).toEqual([
      'duplicate',
      'empty-value',
      'missing-from-example',
      'missing-from-local',
      'unused',
    ]);
  });
});
