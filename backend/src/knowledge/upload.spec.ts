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
