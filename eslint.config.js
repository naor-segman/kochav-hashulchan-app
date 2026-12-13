import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // dist-shots/ is the build qa/marketingShots*.mjs leave behind (gitignored).
  // Unlisted, one screenshot run turned `npm run lint` from 10 errors into 739.
  // .claude/worktrees/ holds review agents' copies of the whole repo while they
  // run; `eslint .` linted every one of them (29.9 review).
  // admin-site/dist is `npm run build:admin`'s output (176).
  globalIgnores(['dist', 'dist-shots', '.claude', 'admin-site/dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      // eslint-plugin-react-hooks v7 added this to its recommended preset. It
      // fires on 20 sites here, all the same shape: an effect calls an async
      // loader that resets state synchronously before awaiting. Each one is a
      // small extra render on mount, not a bug — and the real fix is to move
      // the reset out of the mount path per screen, which is a deliberate
      // refactor rather than a mechanical one. Kept as a warning so the debt
      // stays visible instead of being silenced.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
  {
    // Netlify edge functions run on Deno with a `Netlify` global. Without this
    // the file reported two no-undef errors that were genuinely false — and a
    // THIRD, `'html' is not defined`, that was a real bug: the OG rewrite
    // referenced an undeclared variable and threw on every request for as long
    // as it existed. Three errors written off together as "pre-existing" is how
    // it stayed hidden. netlify/ is at zero now, so the next one is visible.
    files: ['netlify/**/*.js'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node, Netlify: 'readonly' },
    },
  },
  {
    // Tests run under Node, not in a browser. The base config gives every file
    // `globals.browser` only, so a test that legitimately touches `process`
    // reported `'process' is not defined` — which is the opposite of true here.
    //
    // photoRetention.test.js needs it: the runner's clock is UTC, and every
    // date bug this project has shipped is invisible at offset zero, so the
    // file puts the process in Asia/Jerusalem before asserting anything. Both
    // sets of globals, because these files are also full of DOM.
    files: ['**/*.test.{js,jsx}', 'qa/**/*.{js,jsx,mjs}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
])
