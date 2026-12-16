import type { CheckResult, IssueType, Location, Notice } from '../types.js';

export interface TerminalOptions {
  version: string;
  color: boolean;
  strict: boolean;
}

const MAX_NOTICE_LOCATIONS = 5;

export function formatTerminal(result: CheckResult, options: TerminalOptions): string {
  const paint = createPainter(options.color);
  const { summary, issues, notices, localFiles, exampleFile } = result;
  const lines: string[] = [];

  const sections: { type: IssueType; symbol: string; title: string }[] = [
    {
      type: 'missing-from-example',
      symbol: paint.red('✗'),
      title: `Missing from ${exampleFile}`,
    },
    { type: 'unused', symbol: paint.yellow('⚠'), title: 'Unused variables' },
    {
      type: 'missing-from-local',
      symbol: paint.yellow('⚠'),
      title: `Missing from ${localFiles.join(' and ')}`,
    },
    { type: 'empty-value', symbol: paint.yellow('⚠'), title: 'Empty values' },
    { type: 'duplicate', symbol: paint.yellow('⚠'), title: 'Duplicate definitions' },
  ];

  lines.push(`${paint.bold('envsafe-check')} ${paint.dim(`v${options.version}`)}`, '');
  lines.push('Scanning project...', '');
  lines.push(
    `${paint.green('✓')} Found ${count(summary.references, 'environment reference')} ` +
      paint.dim(`in ${count(result.filesScanned, 'file')}`),
    `${paint.green('✓')} Found ${count(summary.defined, 'defined variable')}`,
    '',
  );

  if (issues.length > 0) lines.push(paint.bold('Issues found:'), '');
  for (const { type, symbol, title } of sections) {
    const group = issues.filter((issue) => issue.type === type);
    if (group.length === 0) continue;
    const width = Math.max(...group.map((issue) => issue.name.length));
    lines.push(`${symbol} ${paint.bold(title)}`, '');
    for (const { name, locations } of group) {
      lines.push(`  ${printable(name.padEnd(width))}  ${paint.dim(describe(type, locations))}`);
    }
    lines.push('');
  }

  for (const { message, locations } of notices) {
    lines.push(`${paint.cyan('ℹ')} ${message}`);
    for (const location of locations.slice(0, MAX_NOTICE_LOCATIONS)) {
      lines.push(`  ${paint.dim(formatLocation(location))}`);
    }
    if (locations.length > MAX_NOTICE_LOCATIONS) {
      lines.push(`  ${paint.dim(`…and ${locations.length - MAX_NOTICE_LOCATIONS} more`)}`);
    }
    lines.push('');
  }

  lines.push(paint.dim('─'.repeat(30)), '');
  if (issues.length === 0) {
    lines.push(paint.green('No issues found.'));
  } else {
    lines.push(paint.bold(`${count(issues.length, 'issue')} found.`), '');
    if (!options.strict && issues.every((issue) => issue.type === 'unused')) {
      lines.push(paint.dim('Unused variables do not fail the check. Use --strict to enforce them.'));
    }
    lines.push(paint.dim('Run with --json for machine-readable output.'));
  }

  return `\n${lines.map((line) => (line ? `  ${line}` : '')).join('\n')}\n\n`;
}

function describe(type: IssueType, locations: Location[]): string {
  const [first, ...rest] = locations;
  if (!first) return '';
  if (type === 'duplicate') {
    return `${printable(first.file)}, lines ${locations.map((location) => location.line).join(', ')}`;
  }
  return formatLocation(first) + (rest.length > 0 ? ` (+${rest.length} more)` : '');
}

function formatLocation({ file, line }: Notice['locations'][number]): string {
  return line === undefined ? printable(file) : `${printable(file)}:${line}`;
}

/** Names and paths come from scanned projects, so they must not control the terminal. */
function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, '?');
}

function count(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? '' : 's'}`;
}

function createPainter(enabled: boolean) {
  const style = (open: number, close: number) => (text: string) =>
    enabled ? `\u001b[${open}m${text}\u001b[${close}m` : text;
  return {
    bold: style(1, 22),
    dim: style(2, 22),
    red: style(31, 39),
    green: style(32, 39),
    yellow: style(33, 39),
    cyan: style(36, 39),
  };
}
