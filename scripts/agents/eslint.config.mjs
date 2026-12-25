// Tooling uses Node ESM, independent of the application's typed TS project.
export default [{
  files: ['**/*.mjs'],
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly' },
  },
  rules: {
    'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    'no-undef': 'error',
    'no-unreachable': 'error',
    'no-eval': 'error',
    'valid-typeof': 'error',
    eqeqeq: 'error',
  },
}];
