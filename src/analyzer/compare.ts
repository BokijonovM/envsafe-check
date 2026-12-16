import type { EnvEntry, EnvFile, Issue, Location, ScanResult } from '../types.js';

/**
 * Variables set by Node tooling, the shell or CI rather than by env files.
 * They are never reported as missing.
 */
const RUNTIME_VARIABLES = new Set([
  'NODE_ENV',
  'CI',
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'PWD',
  'TERM',
  'TMPDIR',
  'TMP',
  'TEMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'NO_COLOR',
  'FORCE_COLOR',
]);

export interface CompareInput {
  references: ScanResult['references'];
  /** `undefined` when the project has no example file; every reference is then missing. */
  example: EnvFile | undefined;
  /** Lowest priority first. When empty, local checks are skipped. */
  locals: EnvFile[];
}

/** Compares source references with env files. Issues are grouped by type and sorted by name. */
export function compare({ references, example, locals }: CompareInput): Issue[] {
  const files = example ? [example, ...locals] : locals;
  const exampleNames = definitionsByName(example ? [example] : []);
  const localNames = definitionsByName(locals);
  const interpolated = new Set(files.flatMap((file) => file.interpolated));

  const missingFromExample: Issue[] = [];
  for (const [name, locations] of references) {
    if (!exampleNames.has(name) && !isRuntimeVariable(name)) {
      missingFromExample.push({ type: 'missing-from-example', name, locations });
    }
  }

  const unused: Issue[] = [];
  for (const [name, definitions] of exampleNames) {
    if (!references.has(name) && !interpolated.has(name)) {
      unused.push({ type: 'unused', name, locations: definitions.map(toLocation) });
    }
  }

  const missingFromLocal: Issue[] = [];
  const emptyValues: Issue[] = [];
  if (locals.length > 0) {
    for (const name of new Set([...exampleNames.keys(), ...references.keys()])) {
      if (localNames.has(name) || isRuntimeVariable(name)) continue;
      const locations = exampleNames.get(name)?.map(toLocation) ?? references.get(name) ?? [];
      missingFromLocal.push({ type: 'missing-from-local', name, locations });
    }
    for (const [name, definitions] of localNames) {
      // Only the definition that wins at runtime matters.
      const effective = definitions[definitions.length - 1];
      if (effective?.isEmpty) {
        emptyValues.push({ type: 'empty-value', name, locations: [toLocation(effective)] });
      }
    }
  }

  const duplicates: Issue[] = [];
  for (const file of files) {
    for (const [name, definitions] of definitionsByName([file])) {
      if (definitions.length > 1) {
        duplicates.push({ type: 'duplicate', name, locations: definitions.map(toLocation) });
      }
    }
  }

  return [missingFromExample, unused, missingFromLocal, emptyValues, duplicates].flatMap((group) =>
    group.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
  );
}

type Definition = EnvEntry & { file: string };

function definitionsByName(files: EnvFile[]): Map<string, Definition[]> {
  const byName = new Map<string, Definition[]>();
  for (const file of files) {
    for (const entry of file.entries) {
      const definitions = byName.get(entry.name) ?? [];
      definitions.push({ ...entry, file: file.path });
      byName.set(entry.name, definitions);
    }
  }
  return byName;
}

function toLocation({ file, line }: Definition): Location {
  return { file, line };
}

function isRuntimeVariable(name: string): boolean {
  return RUNTIME_VARIABLES.has(name) || name.startsWith('npm_');
}
