import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compare } from './analyzer/compare.js';
import { parseEnv } from './parser/env-parser.js';
import { scanProject } from './scanner/scan.js';
import type { CheckOptions, CheckResult, EnvFile, Notice, ScanResult } from './types.js';

export type {
  CheckOptions,
  CheckResult,
  Issue,
  IssueType,
  Location,
  Notice,
  NoticeType,
} from './types.js';

const DEFAULT_EXAMPLE = '.env.example';
const DEFAULT_LOCALS = ['.env', '.env.local'];

/** A problem the user can fix, such as a path that does not exist. */
export class EnvsafeCheckError extends Error {
  override name = 'EnvsafeCheckError';
}

/** Scans a project and compares the variables it reads with its env files. */
export function checkProject(options: CheckOptions = {}): CheckResult {
  const cwd = resolve(options.cwd ?? process.cwd());
  const exampleFile = options.example ?? DEFAULT_EXAMPLE;

  // Read env files first so that a mistyped path fails before the slower scan.
  const example =
    options.example === undefined
      ? readEnvFile(cwd, DEFAULT_EXAMPLE)
      : requireEnvFile(cwd, options.example);
  const locals = options.env?.length
    ? [...new Set(options.env)].map((path) => requireEnvFile(cwd, path))
    : DEFAULT_LOCALS.flatMap((path) => readEnvFile(cwd, path) ?? []);

  const scan = scanProject(cwd);
  const issues = compare({ references: scan.references, example, locals });
  const defined = new Set(
    [...(example ? [example] : []), ...locals].flatMap((file) => file.entries.map((e) => e.name)),
  );

  return {
    summary: {
      references: scan.references.size,
      defined: defined.size,
      issues: issues.length,
    },
    filesScanned: scan.filesScanned,
    exampleFile,
    localFiles: locals.map((file) => file.path),
    issues,
    notices: collectNotices(scan, example !== undefined, locals.length > 0),
  };
}

function collectNotices(scan: ScanResult, hasExample: boolean, hasLocal: boolean): Notice[] {
  const notices: Notice[] = [];
  if (!hasExample) {
    notices.push({
      type: 'no-example-file',
      message: `No ${DEFAULT_EXAMPLE} found. Create one, or pass --example <path>.`,
      locations: [],
    });
  }
  if (!hasLocal) {
    notices.push({
      type: 'no-local-file',
      message: `No ${DEFAULT_LOCALS.join(' or ')} found, so local checks were skipped.`,
      locations: [],
    });
  }
  if (scan.dynamicAccess.length > 0) {
    notices.push({
      type: 'dynamic-access',
      message: 'Dynamic access like process.env[name] cannot be checked:',
      locations: scan.dynamicAccess,
    });
  }
  if (scan.wholeObjectAccess.length > 0) {
    notices.push({
      type: 'whole-object-access',
      message: 'The env object is used as a whole, so variables read through it are not tracked:',
      locations: scan.wholeObjectAccess,
    });
  }
  if (scan.skipped.length > 0) {
    notices.push({
      type: 'skipped-file',
      message: 'Could not be read or parsed, and were skipped:',
      locations: scan.skipped.map((file) => ({ file })),
    });
  }
  return notices;
}

function requireEnvFile(cwd: string, path: string): EnvFile {
  const file = readEnvFile(cwd, path);
  if (!file) throw new EnvsafeCheckError(`Environment file not found: ${path}`);
  return file;
}

/** Returns `undefined` when there is no such file. */
function readEnvFile(cwd: string, path: string): EnvFile | undefined {
  let content: string;
  try {
    content = readFileSync(resolve(cwd, path), 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    // A directory named `.env` is usually a Python virtualenv, not an env file.
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return undefined;
    throw new EnvsafeCheckError(`Cannot read ${path} (${code ?? 'unknown error'})`);
  }
  return { path, ...parseEnv(content) };
}
