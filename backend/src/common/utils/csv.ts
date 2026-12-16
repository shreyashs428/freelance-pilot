/**
 * RFC 4180 CSV reading and writing (no dependencies).
 *
 * Reading: strips a UTF-8 BOM, detects the delimiter (`,` `;` or tab, from the header line
 * outside quotes), supports quoted fields with `""` escapes and line breaks, CRLF/LF/CR, and
 * drops blank lines. Writing: CRLF line endings, quotes only where needed, and neutralises
 * spreadsheet formulas (CSV injection): a text cell starting with `= + - @`, a tab or a CR is
 * prefixed with `'` so Excel/Sheets show it as text instead of evaluating it.
 */

export type CsvCell = string | number | boolean | null | undefined;

export function detectDelimiter(text: string): ',' | ';' | '\t' {
  let inQuotes = false;
  const counts = { ',': 0, ';': 0, '\t': 0 };
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch]++;
  }
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
  return counts[';'] > counts[','] ? ';' : ',';
}

/** Thrown for a file that cannot be read as CSV (`line` is 1-based, counting the header). */
export class CsvSyntaxError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
    this.name = 'CsvSyntaxError';
  }
}

/**
 * Throws `CsvSyntaxError` when a quoted field is never closed: the rest of the file would
 * otherwise be read as one cell, silently swallowing every row after it.
 */
export function parseCsv(input: string, delimiter?: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delim = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false;
  let line = 1;
  let quoteLine = 1;
  const endField = () => {
    row.push(quoted ? field : field.trim());
    field = '';
    quoted = false;
  };
  const endRow = () => {
    endField();
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      inQuotes = true;
      quoted = true;
      quoteLine = line;
      field = '';
    } else if (ch === delim) endField();
    else if (ch === '\n') endRow();
    else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i++;
        line++;
      }
      endRow();
    } else field += ch;
  }
  if (inQuotes) throw new CsvSyntaxError(`Line ${quoteLine} opens a quoted value (") that is never closed, so the rest of the file can't be read. Close the quote or remove it.`, quoteLine);
  if (field !== '' || row.length) endRow();
  return rows;
}

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let s = value;
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n;\t]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Serialises rows (first row = header). Starts with a BOM so Excel reads UTF-8 correctly. */
export function toCsv(rows: CsvCell[][]): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
