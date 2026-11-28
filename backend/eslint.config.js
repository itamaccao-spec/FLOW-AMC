// Kiểm tra mã nguồn backend: npm run lint
const globals = require('globals');
const js = require('@eslint/js');

module.exports = [
  { ignores: ['node_modules/**', 'public/**', 'uploads/**', 'data/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['warn', { allowEmptyCatch: true }],
      'no-control-regex': 'off',
      'no-irregular-whitespace': ['error', { skipStrings: true, skipRegExps: true, skipTemplates: true, skipComments: true }],
      'no-useless-escape': 'off',
    },
  },
];
