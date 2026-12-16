#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { formatJson } from './formatter/json.js';
import { formatTerminal } from './formatter/terminal.js';
import { checkProject, EnvsafeCheckError } from './index.js';

const HELP = `
  Usage: envsafe-check [options]

  Compares the environment variables used in your source code with your env files.

  Options:
    --example <path>  Example file to check against (default: .env.example)
    --env <path>      Local env file to check, repeatable (default: .env and .env.local)
    --strict          Also fail when the example file has unused variables
    --json            Print machine-readable results
    -h, --help        Show this help
    -v, --version     Show the version

  Exit codes:
    0  No issues found
    1  Configuration issues found
    2  Invalid arguments or execution error

  Examples:
    $ envsafe-check
    $ envsafe-check --env .env.production --example .env.example
    $ envsafe-check --strict --json

`;

/** Runs the command and returns its exit code. */
function main(args: string[]): number {
  const options = parseOptions(args);
  const version = readVersion();

  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${version}\n`);
    return 0;
  }

  const strict = options.strict ?? false;
  const result = checkProject({ example: options.example, env: options.env });
  process.stdout.write(
    options.json
      ? formatJson(result, version)
      : formatTerminal(result, { version, strict, color: supportsColor() }),
  );
  return result.issues.some((issue) => strict || issue.type !== 'unused') ? 1 : 0;
}

function parseOptions(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        env: { type: 'string', multiple: true },
        example: { type: 'string' },
        strict: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    }).values;
  } catch (error) {
    // Node appends advice about `--` that does not apply here; keep the first sentence.
    const [message = ''] = (error as Error).message.split(/\. |\n/);
    throw new EnvsafeCheckError(
      `${message.replace(/\.$/, '')}. Run envsafe-check --help for usage.`,
    );
  }
}

function readVersion(): string {
  const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  return (JSON.parse(manifest) as { version: string }).version;
}

/** See https://no-color.org. */
function supportsColor(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
}

// Closing the pipe early (`envsafe-check | head`) is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') process.exitCode = 2;
});

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  const prefix = error instanceof EnvsafeCheckError ? 'Error' : 'Unexpected error';
  process.stderr.write(`\n  ${prefix}: ${message}\n\n`);
  process.exitCode = 2;
}
