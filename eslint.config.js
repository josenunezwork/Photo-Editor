import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import { eslintPlugin as edges } from './scripts/gate/edges/edges.mjs';
import { eslintPlugin as display } from './scripts/gate/roundedPercent.mjs';

/**
 * The lint tier (IMP56 Stage A).
 *
 * This codebase held its idiom by convention for 55 milestones — 14 `any` across 1,669 files,
 * zero `@ts-ignore`, zero empty catches. Nothing enforced it, and it had begun to drift (245 files
 * had diverged on quote style). These rules mechanize conventions the code *already* follows, so
 * the tier is green on day one and every violation from here is genuinely new.
 *
 * Deliberately NOT type-aware (`parserOptions.project` is unset): type-aware linting costs a full
 * program build per run and none of the rules below need type information. If a future rule does,
 * that is its own decision with its own measured cost.
 *
 * A full Prettier reflow is deliberately not adopted — see `.codex/imp56-convention-becomes-enforcement.md`.
 * Reformatting ~311k lines would destroy `git blame` repo-wide and risk the byte-exact surface pins
 * for zero behavioural gain. The drift that actually happened is quote style, and `quotes` closes it.
 */
/**
 * The record-guard vocabulary selectors, hoisted so two config blocks can share them.
 *
 * Flat config REPLACES a rule's options when a later matching block configures the same rule; it
 * does not merge them. `no-restricted-syntax` is now configured twice — once repo-wide for the
 * guard vocabulary, once for the lower layers, which also carry the layering selectors — so the
 * shared half lives here instead of being copied and left to drift.
 */
const RECORD_GUARD_SELECTORS = [
  {
    selector:
      'FunctionDeclaration[id.name=/^(isRecord|isPlainRecord|isExactDataRecord|isPlainObject|isPlainRecordContainer|ownRecord)$/]',
    message:
      'Do not declare a local record guard. Import `isRecord` from @/lib/guards, or `isPlainRecord`/`isExactDataRecord` from @/lib/automation/guards. If yours is deliberately STRICTER than the shared tier, keep it and add an eslint-disable saying exactly how it differs — a stricter guard must never be folded into a weaker one.',
  },
  {
    selector:
      'VariableDeclarator[id.name=/^(isRecord|isPlainRecord|isExactDataRecord|isPlainObject|isPlainRecordContainer|ownRecord)$/] > :matches(ArrowFunctionExpression, FunctionExpression)',
    message:
      'Do not declare a local record guard. Import `isRecord` from @/lib/guards, or `isPlainRecord`/`isExactDataRecord` from @/lib/automation/guards. If yours is deliberately STRICTER than the shared tier, keep it and add an eslint-disable saying exactly how it differs — a stricter guard must never be folded into a weaker one.',
  },
];

/**
 * GR1: the layering contract, closed for `import()`.
 *
 * `no-restricted-imports` only inspects static `ImportDeclaration`s, so a *literal* dynamic import
 * walked straight through the layering block below. That is not hypothetical: it is exactly how
 * `agentBriefProjectHandoff.ts` (a domain contract module) came to own a loader for a React editor
 * that imports the handoff back — a UI↔library cycle the guard was written to prevent and did not
 * see. Lazy staging is legitimate and bundle-motivated; the loader that performs it belongs to the
 * presentation layer that needs it, not to the domain module it happens to sit next to.
 *
 * Only statically analysable specifiers are covered — a literal or a substitution-free template.
 * A computed specifier cannot be classified without type information, which this config
 * deliberately does not build; those remain the reviewer's problem.
 */
const UPPER_LAYER_SPECIFIER = String.raw`/^(?:@\/|(?:\.\.\/)+(?:src\/)?)(?:ui|automationRuntime)(?:\/|$)/`;
const LAYERING_DYNAMIC_IMPORT_MESSAGE =
  'Lower layers must not import the UI, dynamically either. `no-restricted-imports` cannot see an'
  + ' `import()`, which is how a domain module came to own a React loader. Move the lazy entry into'
  + ' the UI module that needs it, keeping the same lazy stages.';
const LAYERING_DYNAMIC_IMPORT_SELECTORS = [
  {
    selector: `ImportExpression[source.value=${UPPER_LAYER_SPECIFIER}]`,
    message: LAYERING_DYNAMIC_IMPORT_MESSAGE,
  },
  {
    // `import(`@/ui/…`)` is a TemplateLiteral, not a Literal, so it needs its own selector or the
    // backtick spelling is a one-character bypass of the rule above.
    selector:
      `ImportExpression[source.expressions.length=0][source.quasis.0.value.cooked=${UPPER_LAYER_SPECIFIER}]`,
    message: LAYERING_DYNAMIC_IMPORT_MESSAGE,
  },
];

/** The four lower layers. Kept as one constant so the blocks below cannot drift apart. */
const LOWER_LAYER_FILES = [
  'src/lib/**/*.{ts,tsx}',
  'src/engine/**/*.{ts,tsx}',
  'src/model/**/*.{ts,tsx}',
  'src/tools/**/*.{ts,tsx}',
];

export default tseslint.config(
  {
    ignores: [
      // Parallel lanes get one git worktree each (AGENTS.md § Session hygiene), and the
      // harness puts them here — inside the repo, each a full copy of the tree with its
      // own `node_modules`. `npm run verify` is plain `eslint .`, so a lane still on disk
      // makes the gate lint hundreds of thousands of files that are not this checkout and
      // exit 1 on code no commit touched. Retiring a worktree is the cleanup step; this
      // keeps a forgotten one from reading as a red gate.
      '.claude/worktrees/**',
      // Git-ignored scratch space: tests that simulate crashes leave generated .mjs files here,
      // and they must not turn a landing gate red.
      '.tmp/**',
      'dist/**',
      // The ADR 0046 agentic artifact builds here so a mode switch can never
      // race the standalone `dist/` the shipped suite and privacy inspector read.
      'dist-agentic/**',
      'coverage/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      'tests/fixtures/photos/',
      '.artifacts/coverage/**',
      '.artifacts/playwright-report/**',
      '.artifacts/test-results/**',
      // Retained evidence includes deliberately mutated fixtures and frozen source copies.
      // Their authored src/scripts/tests originals remain subject to every lint rule.
      '.artifacts/retained/**',
      // Git-ignored scratch: process tests write throwaway scripts here while lint runs beside them.
      '.tmp/**',
      // Lane evidence directories that `.gitignore` keeps local: their scratch scripts can stay on
      // disk after a lane ends. Keep this list in step with the lane-evidence block in `.gitignore`;
      // any other .artifacts/ file is still linted.
      '.artifacts/bootcut2/**',
      '.artifacts/bootcut3/**',
      '.artifacts/bootweight/**',
      '.artifacts/engguard/**',
      '.artifacts/filterspeed/**',
      '.artifacts/gateflakes/**',
      '.artifacts/askwalk/**',
      'supabase/**',
      'public/**',
      // Generated by `npm run automation:agent-kit`. The fix for generated code is the generator.
      'automation-agent-kit/**',
      '*.timestamp-*',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Package order, network doors and giant files. A landing lints only its changed files, so this is where a new
  // violation stops before merge; `npm run edges:check` holds the whole tree to the same records.
  {
    files: ['{src,scripts,desktop}/**/*.{ts,tsx,js,mjs}', 'vite.config.ts'],
    plugins: { edges },
    rules: { 'edges/structure': 'error' },
  },

  // A percent a person reads is rounded. The Ask area overlay writes the centre of a CSS gradient, which nobody reads.
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'src/ui/automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx'],
    plugins: { display },
    rules: { 'display/rounded-percent': 'error' },
  },

  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
    },
    // ESLint 9 turns this on by default in flat config, and `--fix` then DELETES the directive.
    // On first contact that removed six hand-written justifications — including a two-line note
    // explaining why a hook dependency was safe to omit, whose second line was left behind as an
    // orphan. A directive for a rule this config does not enable is a record of intent, not litter;
    // the information in it outlives the rule's absence. Prune stale directives deliberately,
    // never mechanically. This must be set explicitly: omitting it re-enables the default.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      quotes: ['error', 'single', { avoidEscape: true, allowTemplateLiterals: true }],
      'no-empty': ['error', { allowEmptyCatch: false }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      // Control characters in character classes are the point in the text-sanitiser paths
      // (stripping C0 from pasted text, validating archive entry names). The rule cannot tell
      // an intentional \x00-\x1f class from a typo, and every occurrence here is intentional.
      'no-control-regex': 'off',
    },
  },

  // React hook correctness. Five files already carried
  // `// eslint-disable-next-line react-hooks/exhaustive-deps` before any linter existed — the
  // source was written expecting this plugin, so it is installed rather than those lines deleted.
  //
  // GR1: `exhaustive-deps` is an **error**, not a warning. `AGENTS.md` has told contributors since
  // QR1a that a new hook-dependency warning is a build break, but nothing enforced that: `npm run
  // lint` is plain `eslint .` with no `--max-warnings`, so a warning left lint, `npm run verify`
  // and CI's lint step all green. Severity is where the contract belongs — raising it here keeps
  // the existing script interface (no new command to remember, no threshold flag to forget) and
  // makes the documented gate the one the toolchain actually applies. The backlog was already at
  // zero when this flipped (QR1a-b, 2026-09-01), so nothing was silenced to achieve it; the
  // pre-existing hand-written disables named above are untouched and still carry their reasons.
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },

  // NAV3: parent-relative specifiers hide importers from repository-wide path searches.
  // Sibling imports stay local; anything that leaves the directory uses the configured alias.
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./',
              message:
                'Use the `@/` alias for imports that leave the current directory — parent-relative paths hide from grep.',
            },
          ],
        },
      ],
    },
  },

  // enforce-then-prune item 14: execution code must not import the parity-decision table. Non-test
  // files only (its own test imports it), so this is a separate block from NAV3 above.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./',
              message:
                'Use the `@/` alias for imports that leave the current directory — parent-relative paths hide from grep.',
            },
            {
              group: ['@/lib/automation/agent/agentCommandParityDecisions'],
              message:
                'agentCommandParityDecisions is a review-time decision table, not execution input. Execution code must not read it; only its own test may.',
            },
          ],
        },
      ],
    },
  },

  // NAV4: scripts and tests share the `@/` alias, but their legitimate parent imports may target
  // repository-local docs, scripts, or fixtures. Ban only the spellings that resolve into `src/`.
  // The companion plugins are loaded while Vite bundles its config,
  // before that config's alias exists, so its Node-resolved imports must also remain relative.
  {
    files: ['scripts/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    ignores: [
      'scripts/local-ai-companion-plugin.ts',
      'scripts/local-planning-harness-contract.ts',
      'scripts/mcp-companion.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?:\\.\\./)+src(?:/|$)',
              message:
                'Use the `@/` alias for imports into src/ — parent-relative paths hide from grep.',
            },
          ],
        },
      ],
    },
  },

  // The layering contract, enforced instead of merely documented. `engine`/`model` never reach
  // up into the UI; `AGENTS.md` states it and until now nothing checked it.
  {
    files: ['src/lib/**/*.{ts,tsx}', 'src/engine/**/*.{ts,tsx}', 'src/model/**/*.{ts,tsx}', 'src/tools/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // Both `*` and `**`: minimatch's `*` does not cross a `/`, so `@/ui/*` alone would
              // catch `@/ui/panels` but wave through `@/ui/canvas/pixelOps/wholeLayerFilterRegistry`.
              // (The example used to name `wholeLayerFilterParams`, which IMP58 moved down to
              // `src/lib` — the one import this rule was ever suppressed for. Nothing suppresses it
              // now, so the rule is the whole contract rather than most of it.)
              group: [
                '@/ui',
                '@/ui/*',
                '@/ui/**',
                '@/automationRuntime',
                '@/automationRuntime/*',
                '@/automationRuntime/**',
              ],
              message:
                'Lower layers must not import the UI. Move the shared value down into src/lib or src/model instead.',
            },
          ],
        },
      ],
    },
  },

  // Flat config replaces options when matching blocks configure the same rule; it does not merge
  // pattern arrays. This NAV3 composition keeps both import contracts effective in lower layers
  // without changing the established layering block above. Its matching test exemption stays too.
  {
    files: ['src/lib/**/*.{ts,tsx}', 'src/engine/**/*.{ts,tsx}', 'src/model/**/*.{ts,tsx}', 'src/tools/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./',
              message:
                'Use the `@/` alias for imports that leave the current directory — parent-relative paths hide from grep.',
            },
            {
              group: [
                '@/ui',
                '@/ui/*',
                '@/ui/**',
                '@/automationRuntime',
                '@/automationRuntime/*',
                '@/automationRuntime/**',
              ],
              message:
                'Lower layers must not import the UI. Move the shared value down into src/lib or src/model instead.',
            },
            {
              group: ['@/lib/automation/agent/agentCommandParityDecisions'],
              message:
                'agentCommandParityDecisions is a review-time decision table, not execution input. Execution code must not read it; only its own test may.',
            },
          ],
        },
      ],
    },
  },

  // `src/lib/automation` is UI-neutral (enforce-then-prune item 8): the full lower-layer contract
  // plus no React / Radix / icon imports. Repeats every pattern of the composition block above.
  {
    files: ['src/lib/automation/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./',
              message:
                'Use the `@/` alias for imports that leave the current directory — parent-relative paths hide from grep.',
            },
            {
              group: [
                '@/ui',
                '@/ui/*',
                '@/ui/**',
                '@/automationRuntime',
                '@/automationRuntime/*',
                '@/automationRuntime/**',
              ],
              message:
                'Lower layers must not import the UI. Move the shared value down into src/lib or src/model instead.',
            },
            {
              group: ['@/lib/automation/agent/agentCommandParityDecisions'],
              message:
                'agentCommandParityDecisions is a review-time decision table, not execution input. Execution code must not read it; only its own test may.',
            },
            {
              group: ['react', 'react-dom', 'react-dom/*', 'react/*', '@radix-ui/*', 'lucide-react'],
              message:
                'src/lib/automation is UI-neutral: no React, DOM-component or icon imports. Put the component in src/ui/automation.',
            },
          ],
        },
      ],
    },
  },

  // `src` is a browser bundle: a stray console.log ships to users. CLI scripts and the e2e suites
  // print for a living, so the rule is scoped rather than globally weakened.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: { 'no-console': 'error' },
  },

  // The record-guard vocabulary, kept from drifting a second time.
  //
  // IMP56 Stage B found this predicate existing as 25 private copies that had diverged into six
  // semantics under two names — including two functions *named* `isPlainRecord` whose bodies did no
  // prototype check at all, and two halves of one ADR contract enforcing different tiers on the same
  // bytes. Consolidating them was the fix; this rule is what stops it happening again, because
  // nothing in the repo would otherwise notice the 26th copy.
  //
  // Three modules are exempt because they ARE the vocabulary: `src/lib/guards.ts` (`isRecord`) and
  // `src/lib/automation/guards.ts` (`isPlainRecord`, `isExactDataRecord`).
  //
  // Legitimate exceptions exist and carry an inline disable naming the reason — a guard that is
  // deliberately *stricter* than the shared tier must not be folded into it, since that would be a
  // weakening. `isObjectLike` is deliberately absent from this list: that name was chosen in IMP56
  // precisely to mean "not a record guard — arrays pass", so banning it would punish the fix.
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['src/lib/guards.ts', 'src/lib/automation/guards.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...RECORD_GUARD_SELECTORS],
    },
  },

  // GR1: the layering contract, closed for literal `import()`.
  //
  // This block MUST repeat the record-guard selectors. Flat config replaces a rule's options when a
  // later matching block configures the same rule — the same trap the NAV3 composition above
  // documents for `no-restricted-imports` — so configuring `no-restricted-syntax` here with only the
  // layering selectors would silently un-guard the record vocabulary across all of `src/lib`,
  // `src/engine`, `src/model` and `src/tools`. Both halves are shared constants precisely so this
  // composition cannot drift.
  {
    files: LOWER_LAYER_FILES,
    // Both exemptions of the block above are repeated for the same replace-not-merge reason: the
    // two vocabulary modules live under `src/lib`, so omitting them here would make the shared
    // guards unsatisfiable. `**/*.test` keeps the layering selectors off test doubles, matching the
    // established layering blocks; lower-layer tests stay covered for record guards by the block
    // above, which does not exempt them.
    ignores: ['**/*.test.{ts,tsx}', 'src/lib/guards.ts', 'src/lib/automation/guards.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...RECORD_GUARD_SELECTORS, ...LAYERING_DYNAMIC_IMPORT_SELECTORS],
    },
  },
);
