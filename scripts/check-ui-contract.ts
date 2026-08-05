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
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname ?? __dirname, '..');
const SRC = join(ROOT, 'src');

interface Violation {
  file: string;
  line: number;
  rule: string;
  excerpt: string;
}

const violations: Violation[] = [];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

const RULES: Array<{ rule: string; pattern: RegExp }> = [
  // 1 — rounded-md drift (word boundary keeps rounded-md-only, not rounded-m).
  { rule: 'rounded-md is banned; use the bare `rounded` utility', pattern: /\brounded-md\b/ },
  // 2 — ASCII ellipsis in label/title string values. Tight on purpose: only
  // fires when the three dots appear inside a single-line label:/title:
  // string literal, the shape menu items and dialog titles use.
  {
    rule: 'label/title strings must use the Unicode ellipsis (…), not three ASCII dots',
    pattern: /\b(?:label|title):\s*['"][^'"\n]*\.\.\.[^'"\n]*['"]/,
  },
  // 3 — product-name misspellings inside string literals.
  {
    rule: 'the product name is spelled exactly "GIMPshop Web"',
    pattern: /['"`][^'"`\n]*(?:GimpShop Web|Gimpshop Web|GIMPShop Web|GIMPSHOP Web)[^'"`\n]*['"`]/,
  },
  // 4 — alert body copy in text-danger (single-line JSX shape only; the
  // multi-line card pattern this pins renders prose in text-primary).
  {
    rule: 'role="alert" body copy renders as primary text inside the danger card, not text-danger',
    pattern: /role="alert"[^\n>]*className="[^"\n]*text-danger/,
  },
];

for (const file of walk(SRC)) {
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((text, i) => {
    for (const { rule, pattern } of RULES) {
      if (pattern.test(text)) {
        violations.push({ file: rel, line: i + 1, rule, excerpt: text.trim().slice(0, 120) });
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`check-ui-contract: ${violations.length} violation(s)\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line}\n    rule: ${v.rule}\n    ${v.excerpt}\n`);
  }
  process.exit(1);
}

console.log('check-ui-contract: clean (4 rules over src/**/*.{ts,tsx}, tests excluded)');
