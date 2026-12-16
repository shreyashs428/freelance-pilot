import { BadRequestException } from '@nestjs/common';
import { decodeTextUpload } from './knowledge.service';

describe('decodeTextUpload', () => {
  it('decodes UTF-8 and strips the BOM', () => {
    expect(decodeTextUpload(Buffer.from('﻿# Notes — café', 'utf8'))).toBe('# Notes — café');
  });
  it('rejects invalid UTF-8', () => {
    expect(() => decodeTextUpload(Buffer.from([0x48, 0xff, 0xfe, 0x00]))).toThrow(BadRequestException);
  });
  it('rejects binary content with NUL bytes', () => {
    expect(() => decodeTextUpload(Buffer.from('abc\u0000def'))).toThrow(/binary/);
  });
});

describe('decodeTextUpload with Windows encodings (Round 13)', () => {
  it('decodes Windows-1252 text that is not valid UTF-8', () => {
    expect(decodeTextUpload(Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x35]))).toBe('Café €5');
  });
  it('decodes UTF-16 with a byte-order mark (both byte orders)', () => {
    expect(decodeTextUpload(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Zoë Ölberg', 'utf16le')]))).toBe('Zoë Ölberg');
    const be = Buffer.from('Zoë Ölberg', 'utf16le').swap16();
    expect(decodeTextUpload(Buffer.concat([Buffer.from([0xfe, 0xff]), be]))).toBe('Zoë Ölberg');
  });
  it('still rejects binary content without NUL bytes', () => {
    expect(() => decodeTextUpload(Buffer.from([0xff, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x80]))).toThrow(/must be text/);
  });
});
