import type { EnvEntry, ParsedEnv } from '../types.js';

// Follows dotenv's grammar: optional `export`, `NAME=value` or `NAME: value`.
const ASSIGNMENT = /^\s*(?:export\s+)?([\w.-]+)(?:\s*=|:\s)\s*/;
const INTERPOLATION = /(?<!\\)\$\{?([A-Za-z_]\w*)/g;
// A closing quote only counts when nothing but a comment follows it.
const QUOTED: Record<string, RegExp> = {
  "'": /'((?:\\'|[^'])*)'(?=[^\S\n]*(?:#|\n|$))/y,
  '"': /"((?:\\"|[^"])*)"(?=[^\S\n]*(?:#|\n|$))/y,
  '`': /`((?:\\`|[^`])*)`(?=[^\S\n]*(?:#|\n|$))/y,
};

/** Parses env file content into names and lines. Values are inspected, never returned. */
export function parseEnv(content: string): ParsedEnv {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const entries: EnvEntry[] = [];
  const interpolated = new Set<string>();

  let offset = 0;
  let line = 1;
  while (offset < text.length) {
    let end = endOfLine(text, offset);
    const assignment = ASSIGNMENT.exec(text.slice(offset, end));

    if (assignment?.[1]) {
      const value = readValue(text, offset + assignment[0].length, end);
      entries.push({ name: assignment[1], line, isEmpty: value.text.trim() === '' });
      if (value.interpolates) {
        for (const [, name] of value.text.matchAll(INTERPOLATION)) {
          if (name) interpolated.add(name);
        }
      }
      end = value.end;
    }

    line += text.slice(offset, end).split('\n').length;
    offset = end + 1;
  }

  return { entries, interpolated: [...interpolated] };
}

/** Reads the value starting at `start`. `end` is the end of the value's last line. */
function readValue(text: string, start: number, lineEnd: number) {
  const quote = text.charAt(start);
  const pattern = QUOTED[quote];
  if (pattern && start < lineEnd) {
    pattern.lastIndex = start;
    const match = pattern.exec(text);
    if (match) {
      return {
        text: match[1] ?? '',
        interpolates: quote !== "'",
        end: endOfLine(text, start + match[0].length),
      };
    }
  }

  // Like dotenv, an unquoted `#` always starts a comment.
  const raw = text.slice(start, lineEnd).split('#', 1)[0] ?? '';

  // An unquoted multi-line PEM key is invalid, but its base64 lines can look like
  // `NAME=`. Skip the whole block so key material is never mistaken for a name.
  if (raw.includes('-----BEGIN') && !raw.includes('-----END')) {
    const footer = text.indexOf('-----END', lineEnd);
    if (footer !== -1) return { text: raw, interpolates: false, end: endOfLine(text, footer) };
  }

  return { text: raw, interpolates: true, end: lineEnd };
}

function endOfLine(text: string, from: number): number {
  const index = text.indexOf('\n', from);
  return index === -1 ? text.length : index;
}
