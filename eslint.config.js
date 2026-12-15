import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default [
  {
    ignores: ['**/node_modules/', '**/.wrangler/', '**/public/game.js', 'jetstrike/'],
  },
  js.configs.recommended,
  {
    // Browser code: the games' sources and the portal's front end
    files: ['*/src/**/*.js', '*/public/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['arcade/public/sw.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    // Cloudflare Worker code
    files: ['*/worker/**/*.js'],
    languageOptions: { globals: globals.serviceworker },
  },
  {
    files: ['*/scripts/**/*.mjs', 'eslint.config.js'],
    languageOptions: { globals: globals.node },
  },
  {
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
    },
  },
  prettier,
];
