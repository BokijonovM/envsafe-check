import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/parser/env-parser.js';

const names = (content: string) => parseEnv(content).entries.map((entry) => entry.name);
const emptyNames = (content: string) =>
  parseEnv(content)
    .entries.filter((entry) => entry.isEmpty)
    .map((entry) => entry.name);

describe('parseEnv', () => {
  it('returns nothing for empty, blank and comment-only files', () => {
    expect(parseEnv('')).toEqual({ entries: [], interpolated: [] });
    expect(names('\n  \n\t\n')).toEqual([]);
    expect(names('# API_KEY=abc\n  # OTHER=1')).toEqual([]);
  });

  it('records names and line numbers', () => {
    expect(parseEnv('A=1\n\n# note\nB=2').entries).toEqual([
      { name: 'A', line: 1, isEmpty: false },
      { name: 'B', line: 4, isEmpty: false },
    ]);
  });

  it('supports the syntax dotenv accepts', () => {
    expect(names('export A=1\n  B = 2\nC: 3\nD="x" # note')).toEqual(['A', 'B', 'C', 'D']);
  });

  it('supports different naming conventions', () => {
    expect(names('UPPER_1=1\ncamelCase=1\nsnake_case=1\ndotted.name=1\nwith-dash=1')).toEqual([
      'UPPER_1',
      'camelCase',
      'snake_case',
      'dotted.name',
      'with-dash',
    ]);
  });

  it('handles a byte order mark and Windows line endings', () => {
    expect(parseEnv('﻿A=1\r\nB=\r\nC=3\r\n').entries).toEqual([
      { name: 'A', line: 1, isEmpty: false },
      { name: 'B', line: 2, isEmpty: true },
      { name: 'C', line: 3, isEmpty: false },
    ]);
  });

  it('keeps every duplicate definition', () => {
    expect(parseEnv('A=1\nB=2\nA=3').entries.filter((e) => e.name === 'A')).toHaveLength(2);
  });

  it('detects empty values', () => {
    expect(emptyNames('A=\nB=""\nC=\'\'\nD="  "\nE= # note\nF=x\nG="#x"\nH=0')).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
    ]);
  });

  it('treats text after a closing quote as part of the value, like dotenv', () => {
    expect(emptyNames('A=""x\nB="" # note\nC=\'\'"')).toEqual(['B']);
  });

  it('does not read names inside multi-line quoted values', () => {
    const content = 'KEY="first\nFAKE=1\nlast"\nNEXT=1';
    expect(parseEnv(content).entries).toEqual([
      { name: 'KEY', line: 1, isEmpty: false },
      { name: 'NEXT', line: 4, isEmpty: false },
    ]);
  });

  it('recovers from an unclosed quote', () => {
    expect(names('A="oops\nB=2')).toEqual(['A', 'B']);
  });

  it('never mistakes unquoted PEM content for a variable', () => {
    const pem = 'KEY=-----BEGIN KEY-----\nc2VjcmV0=\n-----END KEY-----\nNEXT=1';
    expect(names(pem)).toEqual(['KEY', 'NEXT']);
  });

  it('collects interpolated names, except in single quotes', () => {
    const content = 'A=http://${HOST}:$PORT\nB=\'$SINGLE\'\nC="\\$ESCAPED ${DEEP:-x}"';
    expect(parseEnv(content).interpolated).toEqual(['HOST', 'PORT', 'DEEP']);
  });

  it('never returns values', () => {
    expect(JSON.stringify(parseEnv('A=s3cret\nB="s3cret\ns3cret"'))).not.toContain('s3cret');
  });
});
