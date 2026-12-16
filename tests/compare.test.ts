import { describe, expect, it } from 'vitest';
import { compare } from '../src/analyzer/compare.js';
import { parseEnv } from '../src/parser/env-parser.js';
import type { EnvFile, IssueType } from '../src/types.js';

const references = (...names: string[]) =>
  new Map(names.map((name) => [name, [{ file: 'a.ts', line: 1 }]]));
const envFile = (path: string, content: string): EnvFile => ({ path, ...parseEnv(content) });
const example = (content: string) => envFile('.env.example', content);

function run(
  used: string[],
  exampleFile: EnvFile | undefined,
  locals: EnvFile[] = [],
): [IssueType, string][] {
  return compare({ references: references(...used), example: exampleFile, locals }).map((issue) => [
    issue.type,
    issue.name,
  ]);
}

describe('compare', () => {
  it('finds no issues when everything matches', () => {
    expect(run(['A'], example('A='), [envFile('.env', 'A=1')])).toEqual([]);
  });

  it('reports variables missing from the example, sorted by name', () => {
    expect(run(['B', 'A', 'C'], example('C='))).toEqual([
      ['missing-from-example', 'A'],
      ['missing-from-example', 'B'],
    ]);
  });

  it('treats a missing example file as an empty one', () => {
    expect(run(['A'], undefined)).toEqual([['missing-from-example', 'A']]);
  });

  it('reports unused example variables, unless another value uses them', () => {
    expect(run(['URL'], example('OLD=1\nHOST=x\nURL=http://${HOST}'))).toEqual([['unused', 'OLD']]);
  });

  it('reports documented and referenced variables missing from local files', () => {
    expect(run(['A', 'B'], example('A='), [envFile('.env.local', 'C=1')])).toEqual([
      ['missing-from-example', 'B'],
      ['missing-from-local', 'A'],
      ['missing-from-local', 'B'],
    ]);
  });

  it('accepts a variable defined in any local file', () => {
    const locals = [envFile('.env', 'A=1'), envFile('.env.local', 'B=1')];
    expect(run(['A', 'B'], example('A=\nB='), locals)).toEqual([]);
  });

  it('skips local checks without a local file', () => {
    expect(run(['A'], example('A='))).toEqual([]);
  });

  it('only reports an empty value when it is the one that wins', () => {
    const filledLater = [envFile('.env', 'A='), envFile('.env.local', 'A=1')];
    expect(run(['A'], example('A='), filledLater)).toEqual([]);

    const emptiedLater = [envFile('.env', 'A=1'), envFile('.env.local', 'A=')];
    expect(run(['A'], example('A='), emptiedLater)).toEqual([['empty-value', 'A']]);
  });

  it('reports duplicates per file with every line, not across files', () => {
    const issues = compare({
      references: references('A'),
      example: example('A=\nA='),
      locals: [envFile('.env', 'A=1'), envFile('.env.local', 'A=2')],
    });
    expect(issues).toEqual([
      {
        type: 'duplicate',
        name: 'A',
        locations: [
          { file: '.env.example', line: 1 },
          { file: '.env.example', line: 2 },
        ],
      },
    ]);
  });

  it('does not expect env files to define runtime variables', () => {
    const local = [envFile('.env', '')];
    expect(run(['NODE_ENV', 'CI', 'npm_package_version'], example('NODE_ENV='), local)).toEqual([]);
  });
});
