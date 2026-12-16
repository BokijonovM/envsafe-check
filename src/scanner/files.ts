import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import ignore, { type Ignore } from 'ignore';

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx|vue|svelte|astro)$/;
const MINIFIED_FILE = /\.min\.[cm]?js$/;

const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.vercel',
  '.yarn',
]);

interface IgnoreRules {
  directory: string;
  rules: Ignore;
}

/** Finds source files below `root`, returning absolute paths in a stable order. */
export function findSourceFiles(root: string): { files: string[]; unreadable: string[] } {
  const files: string[] = [];
  const unreadable: string[] = [];

  const visit = (directory: string, inherited: IgnoreRules[]) => {
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      // One protected folder (e.g. a Docker volume) should not abort the scan.
      if (directory === root) throw error;
      unreadable.push(directory);
      return;
    }

    const own = readIgnoreRules(directory);
    const rules = own ? [...inherited, own] : inherited;

    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(directory, entry.name);
      // Symlinks are neither files nor directories here, which also avoids cycles.
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name) && !isIgnored(path, true, rules)) {
          visit(path, rules);
        }
      } else if (
        entry.isFile() &&
        SOURCE_FILE.test(entry.name) &&
        !MINIFIED_FILE.test(entry.name) &&
        !isIgnored(path, false, rules)
      ) {
        files.push(path);
      }
    }
  };

  visit(root, readParentIgnoreRules(root));
  return { files, unreadable };
}

function readIgnoreRules(directory: string): IgnoreRules | undefined {
  try {
    const content = readFileSync(join(directory, '.gitignore'), 'utf8');
    return { directory, rules: ignore().add(content) };
  } catch {
    return undefined;
  }
}

/** When run inside a monorepo package, the repository's root `.gitignore` applies too. */
function readParentIgnoreRules(root: string): IgnoreRules[] {
  const found: IgnoreRules[] = [];
  let directory = root;
  while (!existsSync(join(directory, '.git'))) {
    const parent = dirname(directory);
    if (parent === directory) return []; // Not in a repository.
    directory = parent;
    const rules = readIgnoreRules(directory);
    if (rules) found.unshift(rules);
  }
  return found;
}

/** The deepest `.gitignore` with an opinion wins, as in git. */
function isIgnored(path: string, isDirectory: boolean, rules: IgnoreRules[]): boolean {
  for (let i = rules.length - 1; i >= 0; i--) {
    const { directory, rules: matcher } = rules[i] as IgnoreRules;
    const relativePath = relative(directory, path).split(sep).join('/');
    const result = matcher.test(isDirectory ? `${relativePath}/` : relativePath);
    if (result.ignored) return true;
    if (result.unignored) return false;
  }
  return false;
}
