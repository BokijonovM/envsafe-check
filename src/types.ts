/** A position in a project file. `file` is relative to the project root and uses `/`. */
export interface Location {
  file: string;
  line: number;
}

/**
 * One assignment in an env file. The value itself is deliberately not part of
 * this type: once a file is parsed, secrets cannot reach any output.
 */
export interface EnvEntry {
  name: string;
  line: number;
  isEmpty: boolean;
}

export interface ParsedEnv {
  entries: EnvEntry[];
  /** Names used inside other values, e.g. `HOST` in `URL=http://${HOST}`. */
  interpolated: string[];
}

export interface EnvFile extends ParsedEnv {
  path: string;
}

export interface ScanResult {
  filesScanned: number;
  /** Referenced variable name -> every place it is read. */
  references: Map<string, Location[]>;
  /** Accesses whose name is only known at runtime, e.g. `process.env[name]`. */
  dynamicAccess: Location[];
  /** Places where the env object is used as a whole, e.g. `schema.parse(process.env)`. */
  wholeObjectAccess: Location[];
  /** Files or directories that could not be read or parsed. */
  skipped: string[];
}

export type IssueType =
  | 'missing-from-example'
  | 'unused'
  | 'missing-from-local'
  | 'empty-value'
  | 'duplicate';

export interface Issue {
  type: IssueType;
  name: string;
  /** Where the variable is used or defined, depending on the issue type. */
  locations: Location[];
}

export type NoticeType =
  | 'no-example-file'
  | 'no-local-file'
  | 'dynamic-access'
  | 'whole-object-access'
  | 'skipped-file';

/** Informational only: notices never affect the exit code. */
export interface Notice {
  type: NoticeType;
  message: string;
  /** `line` is absent when the notice is about a whole file. */
  locations: { file: string; line?: number }[];
}

export interface CheckOptions {
  /** Project root. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Example file. Defaults to `.env.example`. */
  example?: string;
  /** Local env files, lowest priority first. Defaults to `.env` and `.env.local`. */
  env?: string[];
}

export interface CheckResult {
  summary: {
    /** Distinct variables read in source code. */
    references: number;
    /** Distinct variables defined across the env files that were read. */
    defined: number;
    issues: number;
  };
  filesScanned: number;
  exampleFile: string;
  /** Local env files that were found and compared. */
  localFiles: string[];
  issues: Issue[];
  notices: Notice[];
}
