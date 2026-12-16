import { csvCell, detectDelimiter, parseCsv, toCsv } from './csv';

describe('csv', () => {
  it('parses quotes, escaped quotes, embedded newlines, CRLF and a BOM', () => {
    const text = '﻿Name,Notes\r\n"Chen, Sarah","said ""hi""\nthen left"\r\nBob,  plain  \r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ['Name', 'Notes'],
      ['Chen, Sarah', 'said "hi"\nthen left'],
      ['Bob', 'plain'],
    ]);
  });

  it('detects semicolon and tab delimiters from the header line', () => {
    expect(detectDelimiter('a;b;c\n1,5;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc')).toBe('\t');
    expect(detectDelimiter('"x;y",b,c')).toBe(',');
    expect(parseCsv('Name;Value\nAcme;18,5')).toEqual([['Name', 'Value'], ['Acme', '18,5']]);
  });

  it('keeps a last row without a trailing newline and skips blank lines', () => {
    expect(parseCsv('a,b\n\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,b\n1,')).toEqual([['a', 'b'], ['1', '']]);
  });

  it('neutralises formulas and quotes only when needed', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('+1 415 555')).toBe("'+1 415 555");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(true)).toBe('true');
  });

  it('round-trips through toCsv → parseCsv', () => {
    const rows = [['Name', 'Notes'], ['Chen, Sarah', 'line 1\nline "2"'], ['Plain', '']];
    expect(parseCsv(toCsv(rows))).toEqual([['Name', 'Notes'], ['Chen, Sarah', 'line 1\nline "2"'], ['Plain', '']]);
  });
});
