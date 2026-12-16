'use strict';
/**
 * NestJS 12 ships ESM-only packages. Jest (on Node < 24.9) cannot `require()` ESM, so this
 * transformer compiles those node_modules files (and our TypeScript) to CommonJS with
 * `ts.transpileModule`. `import.meta.url` (not valid in CJS) is rewritten to the file URL.
 */
const crypto = require('crypto');
const ts = require('typescript');

const compilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  esModuleInterop: true,
  allowJs: true,
  experimentalDecorators: true,
  emitDecoratorMetadata: true,
  sourceMap: false,
  inlineSourceMap: true,
  inlineSources: true,
};

module.exports = {
  getCacheKey(src, filename, opts) {
    return crypto.createHash('sha1').update('v4').update(filename).update(src).update(opts?.configString ?? '').digest('hex');
  },
  process(src, filename) {
    const code = src.replace(/import\.meta\.url/g, 'require("url").pathToFileURL(__filename).href')
      .replace(/\b(const|let) require\s*=/g, '$1 __esmRequire =').replace(/import\.meta\.dirname/g, '__dirname').replace(/import\.meta\.filename/g, '__filename');
    const out = ts.transpileModule(code, { compilerOptions, fileName: filename });
    return { code: out.outputText };
  },
};
