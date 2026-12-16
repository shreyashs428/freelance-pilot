import { csvCell, CsvSyntaxError, detectDelimiter, parseCsv, toCsv } from './csv';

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

describe('parseCsv with an unclosed quote (Round 13)', () => {
  it('throws a CsvSyntaxError naming the line the quote opened on (CRLF, LF and CR line ends)', () => {
    for (const nl of ['\r\n', '\n', '\r']) {
      const text = ['Name,Company', 'Grace,Navy', '"Ada, Byron,Engines', 'Alan,Bletchley', ''].join(nl);
      let err: unknown;
      try {
        parseCsv(text);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(CsvSyntaxError);
      expect((err as CsvSyntaxError).line).toBe(3);
      expect((err as Error).message).toMatch(/^Line 3 opens a quoted value/);
    }
  });

  it('counts lines inside closed multi-line quotes, and still parses well-formed files', () => {
    expect(() => parseCsv('a,b\n"one\ntwo",x\n"open')).toThrow(/^Line 4 /);
    expect(parseCsv('a,b\n"one\r\ntwo",x\n')).toEqual([['a', 'b'], ['one\r\ntwo', 'x']]);
  });
});
