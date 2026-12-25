'use strict';
const { pathToFileURL } = require('node:url');
const ts = require('typescript');

module.exports = {
  process(sourceText, sourcePath) {
    const patched = sourceText.replaceAll(
      'import.meta.url',
      JSON.stringify(pathToFileURL(sourcePath).href),
    );
    const { outputText, sourceMapText } = ts.transpileModule(patched, {
      fileName: sourcePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2023,
        allowJs: true,
        esModuleInterop: true,
        sourceMap: false,
      },
    });
    return { code: outputText, map: sourceMapText };
  },
};
