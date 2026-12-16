import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanProject, scanSource } from '../src/scanner/scan.js';
import { createProject } from './helpers.js';

function scan(source: string, file = 'file.ts') {
  const found = { names: [] as string[], dynamic: [] as number[], whole: [] as number[] };
  scanSource(source, file, {
    reference: (name) => found.names.push(name),
    dynamic: (line) => found.dynamic.push(line),
    wholeObject: (line) => found.whole.push(line),
  });
  found.names.sort();
  return found;
}

const onlyNames = (...names: string[]) => ({ names, dynamic: [], whole: [] });

describe('scanSource', () => {
  it.each([
    ['process.env.API_URL'],
    ['process.env["API_URL"]'],
    ["process.env['API_URL']"],
    ['process.env[`API_URL`]'],
    ['process.env?.API_URL'],
    ['process?.env?.API_URL'],
    ['process.env.API_URL!'],
    ['(process.env as any).API_URL'],
    ['globalThis.process.env.API_URL'],
    ['import.meta.env.API_URL'],
    ['import.meta.env["API_URL"]'],
    ['(import.meta as any).env.API_URL'],
    ['const { API_URL } = process.env'],
    ['const { API_URL: url = "x" } = process.env'],
    ['const { env: { API_URL } } = process'],
    ['({ API_URL } = process.env)'],
    ['function f({ API_URL } = process.env) {}'],
    ['"API_URL" in process.env'],
    ['process.env.API_URL ??= "x"'],
  ])('finds the variable in %s', (source) => {
    expect(scan(source)).toEqual(onlyNames('API_URL'));
  });

  it('finds variables inside template literals and JSX', () => {
    expect(scan('const a = `${process.env.HOST}/x/${process.env.PATHNAME}`')).toEqual(
      onlyNames('HOST', 'PATHNAME'),
    );
    expect(scan('const a = <p title={process.env.A}>{process.env.B}</p>', 'a.tsx')).toEqual(
      onlyNames('A', 'B'),
    );
    expect(scan('const a = <p>{process.env.A}</p>', 'a.js')).toEqual(onlyNames('A'));
  });

  it('ignores comments, strings and template text', () => {
    const source = `
      // process.env.LINE_COMMENT
      /* process.env.BLOCK_COMMENT */
      const a = 'process.env.STRING';
      const b = \`process.env.TEMPLATE\`;
    `;
    expect(scan(source)).toEqual(onlyNames());
  });

  it('ignores unrelated objects named env', () => {
    expect(scan('config.env.A; env.B; foo.process.env.C; new.target.env')).toEqual(onlyNames());
  });

  it('keeps unusual naming conventions as written', () => {
    expect(scan('process.env.camelCase; process.env["with-dash"]; process.env.A_1')).toEqual(
      onlyNames('A_1', 'camelCase', 'with-dash'),
    );
  });

  it('reports dynamic access without inventing a variable', () => {
    const source = 'process.env[name];\nprocess.env[`PREFIX_${name}`];\nimport.meta.env[key()];';
    const result = scan(source);
    expect(result.names).toEqual([]);
    expect(result.dynamic.sort()).toEqual([1, 2, 3]);
  });

  it('reports use of the whole env object', () => {
    const source = [
      'schema.parse(process.env);',
      'const env = process.env;',
      'const { A, ...rest } = process.env;',
      'const { env: alias } = process;',
      'process.env.hasOwnProperty("X");',
      'import { env as e } from "node:process";',
    ].join('\n');
    const result = scan(source);
    expect(result.names).toEqual(['A']);
    expect(result.whole.sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('does not count writes as references', () => {
    expect(scan('process.env.A = "1"; delete process.env.B; process.env[c] = "1"')).toEqual(
      onlyNames(),
    );
    expect(scan('process.env.A = process.env.B')).toEqual(onlyNames('B'));
  });

  it('ignores constants that Vite provides, but only on import.meta.env', () => {
    expect(scan('import.meta.env.DEV; import.meta.env.MODE; process.env.MODE')).toEqual(
      onlyNames('MODE'),
    );
  });

  it('parses modern and framework-specific syntax', () => {
    expect(scan('const x = <string>process.env.A;')).toEqual(onlyNames('A'));
    expect(scan('@Injectable() class A { constructor(@Inject() b: B) { process.env.A } }')).toEqual(
      onlyNames('A'),
    );
    expect(scan('// @flow\nconst a: ?string = (process.env.A: any);', 'a.js')).toEqual(
      onlyNames('A'),
    );
    expect(scan('#!/usr/bin/env node\nmodule.exports = process.env.A', 'a.cjs')).toEqual(
      onlyNames('A'),
    );
    expect(scan('import d from "./d.json" assert { type: "json" };\nprocess.env.A')).toEqual(
      onlyNames('A'),
    );
  });

  it('survives very long expressions', () => {
    const source = `const a = ${'"x" + '.repeat(5_000)}process.env.A`;
    expect(scan(source)).toEqual(onlyNames('A'));
  });

  it('reads script blocks of single-file components with correct lines', () => {
    const lines: number[] = [];
    const source =
      '<template>\n  <p>process.env.TEXT</p>\n</template>\n<script setup lang="ts">\nconst a = import.meta.env.VITE_A as string;\n</script>\n';
    scanSource(source, 'App.vue', {
      reference: (name, line) => {
        expect(name).toBe('VITE_A');
        lines.push(line);
      },
      dynamic: () => expect.unreachable(),
      wholeObject: () => expect.unreachable(),
    });
    expect(lines).toEqual([5]);
  });

  it('reads Astro frontmatter', () => {
    expect(scan('---\nconst a = import.meta.env.A;\n---\n<h1>Hi</h1>', 'a.astro')).toEqual(
      onlyNames('A'),
    );
  });
});

describe('scanProject', () => {
  it('scans nested directories and monorepo packages', () => {
    const root = createProject({
      'apps/web/src/lib/deep/a.tsx': 'process.env.WEB',
      'packages/api/src/b.mts': '\nprocess.env.API',
      'c.cjs': 'process.env.ROOT',
      'notes.md': 'process.env.DOCS',
    });
    const result = scanProject(root);
    expect(Object.fromEntries(result.references)).toEqual({
      WEB: [{ file: 'apps/web/src/lib/deep/a.tsx', line: 1 }],
      ROOT: [{ file: 'c.cjs', line: 1 }],
      API: [{ file: 'packages/api/src/b.mts', line: 2 }],
    });
    expect(result.filesScanned).toBe(3);
  });

  it('skips generated directories at any depth', () => {
    const directories = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage'];
    const root = createProject(
      Object.fromEntries(
        directories.flatMap((directory) => [
          [`${directory}/a.js`, 'process.env.SKIPPED'],
          [`packages/app/${directory}/a.js`, 'process.env.SKIPPED'],
        ]),
      ),
    );
    expect(scanProject(root).filesScanned).toBe(0);
  });

  it('respects nested .gitignore files, including negation', () => {
    const root = createProject({
      '.gitignore': 'generated/\n*.gen.ts\n',
      'generated/a.ts': 'process.env.A',
      'b.gen.ts': 'process.env.B',
      'app/.gitignore': '!keep.gen.ts\nlocal.ts\n',
      'app/keep.gen.ts': 'process.env.KEEP',
      'app/local.ts': 'process.env.LOCAL',
      'local.ts': 'process.env.ROOT_LOCAL',
    });
    expect([...scanProject(root).references.keys()]).toEqual(['KEEP', 'ROOT_LOCAL']);
  });

  it('applies the repository .gitignore when run inside a package', () => {
    const root = createProject({
      '.git/HEAD': '',
      '.gitignore': 'generated/\n',
      'packages/api/generated/a.ts': 'process.env.A',
      'packages/api/b.ts': 'process.env.B',
    });
    expect([...scanProject(join(root, 'packages/api')).references.keys()]).toEqual(['B']);
  });

  it('does not follow symlinks', () => {
    const root = createProject({ 'src/a.ts': 'process.env.A' });
    symlinkSync(root, join(root, 'src/loop'));
    expect(scanProject(root).filesScanned).toBe(1);
  });

  it('skips files it cannot parse and keeps going', () => {
    const root = createProject({
      'a.ts': 'const env = {{{ "unterminated',
      'b.ts': 'process.env.B',
    });
    const result = scanProject(root);
    expect(result.skipped).toEqual(['a.ts']);
    expect([...result.references.keys()]).toEqual(['B']);
  });
});
