import type { CheckResult } from '../types.js';

export function formatJson(result: CheckResult, version: string): string {
  const { summary, issues, notices } = result;
  return `${JSON.stringify({ version, summary, issues, notices }, null, 2)}\n`;
}
