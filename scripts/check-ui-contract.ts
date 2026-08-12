/**
 * UI copy/token contract gate (IMP17 integration step).
 *
 * Enforces the mechanically-decidable subset of AGENTS.md's design and copy
 * conventions across `src/`. Every rule here is exact-match with zero known
 * false positives on the tree it landed on; when a rule needs judgment
 * (sentence case, Delete-vs-Remove semantics), it stays a review rule and is
 * deliberately NOT encoded here.
 *
 * Rules:
 *  1. `rounded-md` never appears in a className — AGENTS.md declares it pure
 *     drift over the bare `rounded` utility (identical rendering).
 *  2. Menu/dialog opener labels never use the three-ASCII-dot ellipsis inside
 *     a `label:` / `title:` string — the Unicode `…` (U+2026) is binding.
 *  3. The product name is spelled exactly "GIMPshop Web" wherever a string
 *     literal names it (bans the misspellings, not the absence).
 *  4. `--danger`-class alert prose: `role="alert"` elements never set
 *     `text-danger` on their body copy (IMP17 Lane G normalized all 14 sites
 *     to primary text inside a danger-tinted card; this pins the pattern).
 *  5. No opacity modifier on a semantic token colour (`bg-danger/10`,
 *     `border-accent/40`). Tailwind 3 cannot apply a modifier to a bare
 *     `var(--token)` value, so such a class emits NO CSS AT ALL and the
 *     element silently falls back to Preflight's `#e5e7eb` — losing whatever
 *     state it was signalling. See `tokenAlphaModifierRule` for why the token
 *     list is read out of `tailwind.config.js` instead of being written here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname ?? __dirname, '..');
const SRC = join(ROOT, 'src');
const TAILWIND_CONFIG = join(ROOT, 'tailwind.config.js');

export interface Violation {
  file: string;
  line: number;
  rule: string;
  excerpt: string;
}

export interface Rule {
  rule: string;
  pattern: RegExp;
  /** File extensions the rule inspects. */
  extensions: readonly string[];
  /**
   * Skip lines that are comment prose. Only rule 5 sets this: the two files
   * that document the dead-class defect quote the class they are warning
   * about, and a guard that cannot be written about is a guard nobody
   * explains. A comment emits no CSS, so skipping them costs nothing.
   */
  skipComments?: boolean;
}

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

/**
 * Blank the interior of every block comment, preserving line numbers.
 *
 * `COMMENT_LINE` alone tests each line in isolation, so it sees a JSDoc
 * continuation (`* …`) but not a JSX `{/* … *\/}` block whose continuation
 * lines start with prose. That gap matters more than it looks: the place a
 * banned pattern is most likely to appear in prose is a comment explaining why
 * it is banned. A guard that fires on its own documentation teaches people to
 * delete the explanation, which is the opposite of what it is for — and this
 * one did exactly that on the first comment written about `border-current/30`.
 */
export function blankBlockComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx|css)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Every colour in `tailwind.config.js` whose value is a bare `var(--token)`.
 *
 * This is the exact population the modifier defect applies to, and reading it
 * back out of the config is the point: Tailwind can only synthesise
 * `bg-x/40` when it can parse the underlying colour into channels, which it
 * cannot do for an opaque `var()`. So "is this name bannable?" is not a list
 * somebody maintains — it is a property of how the colour is declared. Give a
 * token an `<alpha-value>`-aware definition later and it drops out of the ban
 * automatically; add a new `var()` token and it is covered the same day.
 */
export function bareVarColorTokens(configSource: string): string[] {
  const start = configSource.indexOf('colors: {');
  if (start < 0) throw new Error('check-ui-contract: tailwind.config.js has no `colors: {` block');

  let depth = 0;
  let end = start;
  for (let i = configSource.indexOf('{', start); i < configSource.length; i += 1) {
    const char = configSource[i];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  const block = configSource.slice(start, end);
  const entry = /(?:^|[{,\s])'?([a-z][a-z\d-]*)'?\s*:\s*'var\(--[a-z\d-]+\)'/g;
  const names = new Set<string>();
  for (const match of block.matchAll(entry)) names.add(match[1]);

  if (names.size === 0) {
    throw new Error('check-ui-contract: found no bare var() colours in tailwind.config.js');
  }
  // Longest first so the alternation prefers `accent-muted` over `accent`.
  return [...names].sort((a, b) => b.length - a.length || a.localeCompare(b));
}

/**
 * Every Tailwind utility family that takes a colour and therefore accepts the
 * `/nn` opacity modifier syntax. `border` carries an optional side/axis letter
 * (`border-l-danger/60`), `divide` an optional axis, `ring` an optional
 * `-offset`.
 */
const COLOR_UTILITY_PREFIXES =
  '(?:bg|text|border(?:-[xytrbles])?|divide(?:-[xy])?|ring(?:-offset)?|outline|from|via|to|placeholder|caret|accent|decoration|shadow|fill|stroke)';

/**
 * Colours with the identical defect that are NOT config tokens, so the
 * config-derived sweep above cannot see them.
 *
 * `currentColor` is the whole population today. Tailwind 3 cannot decompose it
 * into channels any more than it can an opaque `var()`, so `border-current/30`
 * emits no CSS and the element falls back to Preflight's `#e5e7eb` — the exact
 * failure the config rule exists to stop.
 *
 * This was found in the wild TWICE (a batch-treatment status badge and a
 * notification action) *after* the config-derived ban had already shipped,
 * which is the argument for naming it here: deriving the list from the config
 * is the right default and it is not sufficient, because the defect belongs to
 * "colours Tailwind cannot split into channels", a set slightly larger than
 * "colours declared as bare var()".
 */
export const NON_CONFIG_ALPHA_UNSAFE_COLORS = ['current'] as const;

/**
 * Tailwind's own numbered palette hues. A class built from one of these is a FIXED colour: it does
 * not change between the light and dark themes, so it can only ever be tuned for one of them.
 */
const TAILWIND_PALETTE_HUES = [
  'slate', 'gray', 'zinc', 'neutral', 'stone', 'red', 'orange', 'amber', 'yellow', 'lime',
  'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia',
  'pink', 'rose',
] as const;

/**
 * Fixed palette colours in a theme-aware surface (rule 6).
 *
 * The token-alpha defect (rule 5) is about classes that emit NO CSS. This is the quieter sibling:
 * the class emits CSS perfectly, and is simply wrong on one of the two themes. `text-amber-400`
 * reads fine on the dark panel and measures ~1.5:1 on the light one — the app renders it, nobody
 * sees an error, and a light-theme user cannot read the control. That is how the star ratings and
 * the "Planning Canceled" card shipped unreadable, and how `docs/manual/accessibility.md` ended up
 * documenting a WCAG failure instead of the tree fixing it.
 *
 * Use a semantic token (`warn`, `success`, `danger`, `accent`) — each is defined per theme in
 * `src/theme/tokens.css` with its measured contrast recorded beside it.
 *
 * THE ONE LEGITIMATE EXEMPTION is a fixed foreground over a fixed scrim: `text-amber-300` on
 * `bg-black/55` is theme-independent by construction, because the scrim, not the panel, is the
 * background. The rule therefore skips any line that also sets `bg-black/…` or `bg-white/…`.
 *
 * KNOWN LIMIT: `collectViolations` tests one line at a time, so the exemption only works when the
 * scrim and the colour are on the SAME line. A multi-line `className` that splits them would
 * false-positive. Both current exemption sites are single-line; if that changes, widen the check to
 * the enclosing element rather than deleting the rule.
 */
export function fixedPaletteColorPattern(): RegExp {
  return new RegExp(
    '^(?!.*\\bbg-(?:black|white)\\/)' +
      `.*(?<![\\w-])${COLOR_UTILITY_PREFIXES}-(?:${TAILWIND_PALETTE_HUES.join('|')})-\\d{2,3}(?![\\w-])`,
  );
}

export function tokenAlphaModifierPattern(tokens: readonly string[]): RegExp {
  return new RegExp(`(?<![\\w-])${COLOR_UTILITY_PREFIXES}-(?:${tokens.join('|')})\\/\\d+`);
}

export function tokenAlphaModifierRule(configSource: string): Rule {
  // Longest first, so the alternation prefers `accent-muted` over `accent`.
  const tokens = [...bareVarColorTokens(configSource), ...NON_CONFIG_ALPHA_UNSAFE_COLORS]
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  return {
    rule:
      'no opacity modifier on a semantic token colour — Tailwind 3 emits NO CSS for it. ' +
      'Use a plain token class, a named surface token (accent-surface, danger-surface, ' +
      'accent-veil, success-surface, warn-surface), or an explicit ' +
      'bg-[color-mix(in_srgb,var(--token)_N%,transparent)]',
    pattern: tokenAlphaModifierPattern(tokens),
    extensions: ['.ts', '.tsx', '.css'],
    skipComments: true,
  };
}

const TSX_ONLY = ['.ts', '.tsx'] as const;

export function buildRules(configSource: string): Rule[] {
  return [
    // 1 — rounded-md drift (word boundary keeps rounded-md-only, not rounded-m).
    {
      rule: 'rounded-md is banned; use the bare `rounded` utility',
      pattern: /\brounded-md\b/,
      extensions: TSX_ONLY,
    },
    // 2 — ASCII ellipsis in label/title string values. Tight on purpose: only
    // fires when the three dots appear inside a single-line label:/title:
    // string literal, the shape menu items and dialog titles use.
    {
      rule: 'label/title strings must use the Unicode ellipsis (…), not three ASCII dots',
      pattern: /\b(?:label|title):\s*['"][^'"\n]*\.\.\.[^'"\n]*['"]/,
      extensions: TSX_ONLY,
    },
    // 3 — product-name misspellings inside string literals.
    {
      rule: 'the product name is spelled exactly "GIMPshop Web"',
      pattern: /['"`][^'"`\n]*(?:GimpShop Web|Gimpshop Web|GIMPShop Web|GIMPSHOP Web)[^'"`\n]*['"`]/,
      extensions: TSX_ONLY,
    },
    // 4 — alert body copy in text-danger (single-line JSX shape only; the
    // multi-line card pattern this pins renders prose in text-primary).
    {
      rule: 'role="alert" body copy renders as primary text inside the danger card, not text-danger',
      pattern: /role="alert"[^\n>]*className="[^"\n]*text-danger/,
      extensions: TSX_ONLY,
    },
    // 5 — dead token-with-modifier classes.
    tokenAlphaModifierRule(configSource),
    // 6 — fixed palette colours that can only be right on one theme.
    {
      rule:
        'no fixed Tailwind palette colour in a theme-aware surface — it can only be tuned for one ' +
        'theme and will fail contrast on the other. Use a semantic token (warn, success, danger, ' +
        'accent); their per-theme contrast is measured in src/theme/tokens.css. The only exemption ' +
        'is a fixed foreground over a fixed bg-black/… or bg-white/… scrim, on the same line.',
      pattern: fixedPaletteColorPattern(),
      extensions: TSX_ONLY,
      skipComments: true,
    },
  ];
}

export function collectViolations(
  rules: readonly Rule[],
  files: ReadonlyArray<{ file: string; source: string }>,
): Violation[] {
  const violations: Violation[] = [];
  for (const { file, source } of files) {
    const extension = file.slice(file.lastIndexOf('.'));
    // Scan a copy with block-comment interiors blanked, so `skipComments` rules
    // cannot fire on prose. Line numbers and offsets are preserved, and the
    // ORIGINAL text is still used for the excerpt so a real violation reports
    // what the author actually wrote.
    const scannable = blankBlockComments(source).split('\n');
    source.split('\n').forEach((text, i) => {
      const scanned = scannable[i] ?? text;
      for (const rule of rules) {
        if (!rule.extensions.includes(extension)) continue;
        if (rule.skipComments && COMMENT_LINE.test(text)) continue;
        if (rule.pattern.test(rule.skipComments ? scanned : text)) {
          violations.push({ file, line: i + 1, rule: rule.rule, excerpt: text.trim().slice(0, 120) });
        }
      }
    });
  }
  return violations;
}

export function readSourceFiles(): Array<{ file: string; source: string }> {
  return walk(SRC).map((full) => ({
    file: relative(ROOT, full).replaceAll('\\', '/'),
    source: readFileSync(full, 'utf8'),
  }));
}

export function readTailwindConfigSource(): string {
  return readFileSync(TAILWIND_CONFIG, 'utf8');
}

function run(): void {
  const rules = buildRules(readTailwindConfigSource());
  const violations = collectViolations(rules, readSourceFiles());

  if (violations.length > 0) {
    console.error(`check-ui-contract: ${violations.length} violation(s)\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}\n    rule: ${v.rule}\n    ${v.excerpt}\n`);
    }
    process.exit(1);
  }

  console.log(
    `check-ui-contract: clean (${rules.length} rules over src/**/*.{ts,tsx,css}, tests excluded)`,
  );
}

// CLI entrypoint (vite-node scripts/check-ui-contract.ts). Vitest imports the
// pure pieces and drives them with fixtures instead.
if (!process.env.VITEST) run();
