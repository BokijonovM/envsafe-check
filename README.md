# envsafe-check

Find missing, unused, duplicate and empty environment variables before you deploy.

`envsafe-check` parses your JavaScript and TypeScript source, collects every environment variable it reads, and compares that list with your `.env` files. It needs no configuration, makes no network requests, and never prints a variable's value.

```
  envsafe-check v0.1.0

  Scanning project...

  ✓ Found 5 environment references in 2 files
  ✓ Found 5 defined variables

  Issues found:

  ✗ Missing from .env.example

    STRIPE_SECRET_KEY  src/server.ts:4

  ⚠ Unused variables

    OLD_API_URL  .env.example:10

  ⚠ Empty values

    VITE_SUPPORT_EMAIL  .env.local:6

  ...
```

## Install

Run it without installing:

```bash
npx @bokijonovm/envsafe-check
```

Or add it to a project:

```bash
npm install --save-dev @bokijonovm/envsafe-check
```

The installed command is `envsafe-check`, so package scripts can use the short name:

```json
{ "scripts": { "check-env": "envsafe-check" } }
```

Requires Node.js 18.3 or later.

## Usage

Run it from the project root, where your `.env.example` lives:

```bash
npx @bokijonovm/envsafe-check                                   # .env.example, .env and .env.local
npx @bokijonovm/envsafe-check --env .env.production             # check a specific file
npx @bokijonovm/envsafe-check --env .env --env .env.production  # layer files; later ones win
npx @bokijonovm/envsafe-check --example config/example.env      # use another example file
npx @bokijonovm/envsafe-check --strict                          # also fail on unused variables
npx @bokijonovm/envsafe-check --json                            # machine-readable output
```

| Option             | Description                                                            |
| ------------------ | ---------------------------------------------------------------------- |
| `--example <path>` | Example file to check against. Default: `.env.example`                 |
| `--env <path>`     | Local env file to check. Repeatable. Default: `.env` and `.env.local`  |
| `--strict`         | Also fail when the example file has unused variables                   |
| `--json`           | Print machine-readable results                                         |
| `-h`, `--help`     | Show help                                                              |
| `-v`, `--version`  | Show the version                                                       |

### Exit codes

| Code | Meaning                                                                    |
| ---- | -------------------------------------------------------------------------- |
| `0`  | No issues, or only unused variables without `--strict`                     |
| `1`  | Configuration issues found                                                 |
| `2`  | Invalid arguments or execution error. The message is printed to stderr     |

### In CI

```yaml
- run: npx @bokijonovm/envsafe-check
```

CI usually has no `.env` or `.env.local`. The local checks are then skipped, and the check that every variable is documented in `.env.example` still runs.

### In a monorepo

Run it inside each package that has its own `.env.example`. The repository's root `.gitignore` still applies. Run from the root, it scans every package against the root env files.

## What it checks

| Issue type             | Meaning                                                                             |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `missing-from-example` | Read in source code but not defined in `.env.example`                               |
| `unused`               | Defined in `.env.example` but never read in source code                             |
| `missing-from-local`   | In `.env.example` or read in source code, but in none of the local env files        |
| `empty-value`          | Empty in the local env files. Empty values in `.env.example` are normal and ignored |
| `duplicate`            | Defined more than once in the same file                                             |

A variable counts as defined locally if any local file has it, because `.env.local` normally extends `.env`.

### Recognized code

```js
process.env.API_URL;
process.env['API_URL'];
import.meta.env.VITE_API_URL;
const { API_URL, PORT = '3000' } = process.env;
'API_URL' in process.env;
```

Source is parsed into a syntax tree, so comments and strings never produce false matches.

- **Files:** `.js`, `.jsx`, `.ts`, `.tsx`, `.mjs`, `.cjs`, `.mts`, `.cts`, and the script blocks of `.vue`, `.svelte` and `.astro` files.
- **Skipped:** `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next` and similar output folders, `*.min.js`, symlinks, and everything in `.gitignore`.
- **Never reported as missing:** variables set by the runtime, shell or CI (`NODE_ENV`, `CI`, `PATH`, `HOME`, `npm_*` and similar). Vite's own `MODE`, `BASE_URL`, `PROD`, `DEV` and `SSR` are ignored on `import.meta.env`.

## JSON output

```json
{
  "version": "0.1.0",
  "summary": {
    "references": 24,
    "defined": 21,
    "issues": 1
  },
  "issues": [
    {
      "type": "missing-from-example",
      "name": "DATABASE_URL",
      "locations": [{ "file": "src/db.ts", "line": 3 }]
    }
  ],
  "notices": [
    {
      "type": "dynamic-access",
      "message": "Dynamic access like process.env[name] cannot be checked:",
      "locations": [{ "file": "src/flags.ts", "line": 8 }]
    }
  ]
}
```

`references` and `defined` count distinct variable names. `notices` are informational and never affect the exit code.

## Programmatic use

```ts
import { checkProject } from '@bokijonovm/envsafe-check';

const { issues } = checkProject({ cwd: 'packages/api', env: ['.env.production'] });
```

## Limitations

- **Dynamic names.** `process.env[name]` cannot be resolved without running your code. Each place is listed as a note.
- **Indirect access.** Variables read through an alias (`const env = process.env`) or a validator (`schema.parse(process.env)`) are not tracked. These places are listed as a note too. They can make a variable look unused, which is one reason unused variables only fail with `--strict`.
- **Other consumers.** Variables read by Dockerfiles, shell scripts, Prisma schemas or dependencies are not seen, so they can also look unused.
- **Framework-specific APIs.** Expressions in Vue, Svelte and Astro markup, SvelteKit's `$env/*` modules, `Deno.env` and `Bun.env` are not scanned.
- **Optional variables.** A variable with a fallback in code is still expected in `.env.example`.

## Example project

[`example/`](https://github.com/BokijonovM/envsafe-check/tree/main/example) triggers every issue type. From a clone of this repository:

```bash
npm install && npm run build
cd example && node ../dist/cli.js
```

## Development

Running the tests requires Node.js 22.12 or later. The published package supports 18.3 and later.

```bash
npm install
npm test
npm run lint
npm run typecheck
```

## License

[MIT](LICENSE)
