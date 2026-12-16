import { readFileSync } from 'node:fs';
import { extname, relative, sep } from 'node:path';
import { parse, type ParserPlugin } from '@babel/parser';
import type {
  Expression,
  MemberExpression,
  Node,
  ObjectPattern,
  OptionalMemberExpression,
} from '@babel/types';
import type { Location, ScanResult } from '../types.js';
import { findSourceFiles } from './files.js';

type EnvObject = 'process.env' | 'import.meta.env';

/** Receives what `scanSource` finds. `line` is 1-based. */
export interface AccessHandlers {
  reference(name: string, line: number): void;
  dynamic(line: number): void;
  wholeObject(line: number): void;
}

/** Constants that Vite defines itself; they never come from an env file. */
const VITE_CONSTANTS = new Set(['MODE', 'BASE_URL', 'PROD', 'DEV', 'SSR']);

const SCRIPT_BLOCK = /(<script\b(?:"[^"]*"|'[^']*'|[^'">])*>)([\s\S]*?)<\/script\s*>/gi;
const ASTRO_FRONTMATTER = /^(\s*---[^\n]*\n)([\s\S]*?)\n---/;

export function scanProject(root: string): ScanResult {
  const { files, unreadable } = findSourceFiles(root);
  const toRelative = (path: string) => relative(root, path).split(sep).join('/');

  const references = new Map<string, Location[]>();
  const dynamicAccess: Location[] = [];
  const wholeObjectAccess: Location[] = [];
  const skipped = unreadable.map(toRelative);

  for (const path of files) {
    const file = toRelative(path);
    try {
      scanSource(readFileSync(path, 'utf8'), file, {
        reference(name, line) {
          const locations = references.get(name);
          if (locations) locations.push({ file, line });
          else references.set(name, [{ file, line }]);
        },
        dynamic: (line) => dynamicAccess.push({ file, line }),
        wholeObject: (line) => wholeObjectAccess.push({ file, line }),
      });
    } catch {
      skipped.push(file);
    }
  }

  return { filesScanned: files.length, references, dynamicAccess, wholeObjectAccess, skipped };
}

/** Reports every environment access in one source file. Throws if it cannot be parsed. */
export function scanSource(source: string, file: string, handlers: AccessHandlers): void {
  // Parsing dominates the run time and most files never mention `env`.
  if (!/\benv\b/.test(source)) return;

  const extension = extname(file);
  if (['.vue', '.svelte', '.astro'].includes(extension)) {
    const blocks = [...source.matchAll(SCRIPT_BLOCK)];
    const frontmatter = extension === '.astro' ? ASTRO_FRONTMATTER.exec(source) : null;
    if (frontmatter) blocks.push(frontmatter as RegExpExecArray);

    for (const block of blocks) {
      const [, opening = '', code = ''] = block;
      const line = source.slice(0, block.index + opening.length).split('\n').length;
      const jsx = /\blang\s*=\s*["']?[jt]sx\b/.test(opening);
      scanCode(code, jsx ? ['typescript', 'jsx'] : ['typescript'], line, handlers);
    }
    return;
  }

  scanCode(source, pluginsFor(extension), 1, handlers);
}

function pluginsFor(extension: string): ParserPlugin[] {
  if (extension === '.tsx') return ['typescript', 'jsx'];
  // JSX is off here because it makes `<Type>value` casts ambiguous.
  if (/^\.[cm]?ts$/.test(extension)) return ['typescript'];
  return ['flow', 'jsx'];
}

function scanCode(
  code: string,
  plugins: ParserPlugin[],
  startLine: number,
  handlers: AccessHandlers,
): void {
  const ast = parse(code, {
    sourceType: 'unambiguous',
    startLine,
    errorRecovery: true,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowSuperOutsideMethod: true,
    allowUndeclaredExports: true,
    plugins: [
      ...plugins,
      'decorators-legacy',
      'explicitResourceManagement',
      'deprecatedImportAssert',
    ],
  });

  // Parents are visited before their children, so a parent that understands how an
  // env object is used marks it as handled. Any other env object is used as a whole.
  const handled = new Set<Node>();
  const writes = new Set<Node>();

  const reportName = (name: string | undefined, env: EnvObject, line: number) => {
    if (name === undefined) handlers.dynamic(line);
    else if (name in Object.prototype) handlers.wholeObject(line);
    else if (env !== 'import.meta.env' || !VITE_CONSTANTS.has(name)) handlers.reference(name, line);
  };

  const reportPattern = (pattern: ObjectPattern, env: EnvObject) => {
    for (const property of pattern.properties) {
      if (property.type === 'RestElement') handlers.wholeObject(lineOf(property));
      else reportName(staticName(property.key, property.computed), env, lineOf(property));
    }
  };

  /** `{ A, B } = <value>`, or `{ env: { A } } = process`. */
  const visitDestructuring = (target: Node, value: Node | null | undefined) => {
    if (target.type !== 'ObjectPattern' || !value) return;
    const env = envObject(value);
    if (env) {
      handled.add(unwrap(value));
      reportPattern(target, env);
    } else if (isProcess(unwrap(value))) {
      for (const property of target.properties) {
        if (property.type === 'RestElement') continue;
        if (staticName(property.key, property.computed) !== 'env') continue;
        const inner =
          property.value.type === 'AssignmentPattern' ? property.value.left : property.value;
        if (inner.type === 'ObjectPattern') reportPattern(inner, 'process.env');
        else handlers.wholeObject(lineOf(property));
      }
    }
  };

  // An explicit stack keeps very long expressions from overflowing the call stack.
  const stack: Node[] = [ast.program];
  for (let node = stack.pop(); node; node = stack.pop()) {
    switch (node.type) {
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const env = envObject(node.object);
        if (env) {
          handled.add(unwrap(node.object));
          if (!writes.has(node)) {
            reportName(staticName(node.property, node.computed), env, lineOf(node));
          }
        } else if (envObject(node) && !handled.has(node)) {
          handlers.wholeObject(lineOf(node));
        }
        break;
      }
      case 'VariableDeclarator':
        visitDestructuring(node.id, node.init);
        break;
      case 'AssignmentPattern':
        visitDestructuring(node.left, node.right);
        break;
      case 'AssignmentExpression':
        // `process.env.X = 1` sets a variable; `??=` and friends also read it.
        if (node.operator === '=') writes.add(unwrap(node.left));
        visitDestructuring(node.left, node.right);
        break;
      case 'UnaryExpression':
        if (node.operator === 'delete') writes.add(unwrap(node.argument));
        break;
      case 'BinaryExpression': {
        const env = node.operator === 'in' ? envObject(node.right) : undefined;
        if (env) {
          handled.add(unwrap(node.right));
          reportName(staticName(node.left, true), env, lineOf(node));
        }
        break;
      }
      case 'ImportDeclaration':
        if (/^(?:node:)?process$/.test(node.source.value)) {
          for (const specifier of node.specifiers) {
            if (
              specifier.type === 'ImportSpecifier' &&
              staticName(specifier.imported, false) === 'env'
            ) {
              handlers.wholeObject(lineOf(specifier));
            }
          }
        }
        break;
    }
    pushChildren(node, stack);
  }
}

function pushChildren(node: Node, stack: Node[]): void {
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'extra' || key.endsWith('Comments')) continue;
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child.type === 'string') stack.push(child);
    }
  }
}

function envObject(node: Node): EnvObject | undefined {
  const target = unwrap(node);
  if (!isMember(target) || staticName(target.property, target.computed) !== 'env') return undefined;
  const object = unwrap(target.object);
  if (object.type === 'MetaProperty' && object.meta.name === 'import') return 'import.meta.env';
  return isProcess(object) ? 'process.env' : undefined;
}

function isProcess(node: Node): boolean {
  if (node.type === 'Identifier') return node.name === 'process';
  if (!isMember(node) || staticName(node.property, node.computed) !== 'process') return false;
  const object = unwrap(node.object);
  return object.type === 'Identifier' && (object.name === 'globalThis' || object.name === 'global');
}

function isMember(node: Node): node is MemberExpression | OptionalMemberExpression {
  return node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression';
}

/** The property name when it is known statically, otherwise `undefined`. */
function staticName(key: Node, computed: boolean): string | undefined {
  if (key.type === 'StringLiteral') return key.value;
  if (key.type === 'TemplateLiteral' && key.expressions.length === 0) {
    return key.quasis[0]?.value.cooked ?? undefined;
  }
  return key.type === 'Identifier' && !computed ? key.name : undefined;
}

/** Removes type-only wrappers such as `(process.env as Env)` and `process.env!`. */
function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === 'TSAsExpression' ||
    current.type === 'TSSatisfiesExpression' ||
    current.type === 'TSNonNullExpression' ||
    current.type === 'TSTypeAssertion' ||
    current.type === 'TypeCastExpression'
  ) {
    current = current.expression as Expression;
  }
  return current;
}

function lineOf(node: Node): number {
  return node.loc?.start.line ?? 1;
}
