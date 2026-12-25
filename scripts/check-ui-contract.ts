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
 *  3. The app's name is never spelled out in a text a person reads: it comes
 *     from `src/lib/brand.ts`, here and in `desktop/src`. See `brand/nameRule.ts` for
 *     the stored and exchanged words that hold the old name on purpose.
 *  4. `--danger`-class alert prose: `role="alert"` elements never set
 *     `text-danger` on their body copy (IMP17 Lane G normalized all 14 sites
 *     to primary text inside a danger-tinted card; this pins the pattern).
 *  5. No opacity modifier on a semantic token colour (`bg-danger/10`,
 *     `border-accent/40`). Tailwind 3 cannot apply a modifier to a bare
 *     `var(--token)` value, so such a class emits NO CSS AT ALL and the
 *     element silently falls back to Preflight's `#e5e7eb` — losing whatever
 *     state it was signalling. See `tokenAlphaModifierRule` for why the token
 *     list is read out of `tailwind.config.js` instead of being written here.
 *  6. No numbered Tailwind palette hue in a theme-aware surface
 *     (`text-amber-400`). Rule 5's quieter sibling: the class emits CSS
 *     perfectly and is simply FIXED, so it can only be tuned for one theme —
 *     `text-amber-400` reads on the dark panel and measures ~1.5:1 on the light
 *     one. The one exemption is a fixed foreground over a fixed scrim. See
 *     `fixedPaletteColorPattern`.
 *  7. A raw `bg-accent` / `bg-danger` fill never carries label text: those are
 *     semantic STATE surfaces, and an action uses `action` / `danger-action`.
 *     Resolved through the class expander rather than read off the line, so a
 *     className assembled from variables is still seen. See
 *     `semanticActionFillViolations` and `SEMANTIC_ACTION_RULE`.
 *  8. Document preconditions never use "Create or open a document"; the
 *     binding product voice puts "Open or create" in that order.
 *  9. The field-border token is spelled `border-control` and nothing else.
 *     `border-control-border` and `border-border-control` are the two
 *     spellings the tree actually accumulated; neither emits any CSS.
 * 10. A colour utility inside a `className` names a colour the theme actually
 *     declares. This is rule 5's general case: `bg-bg-panel`,
 *     `text-text-primary` and `bg-surface` emit no CSS for the same reason a
 *     modifier on a bare `var()` does — Tailwind has nothing to compile.
 * 11. An accessible name never rides on a host that may not carry one. ARIA 1.2
 *     maps a roleless `div`/`span`/`p`/`pre` (and the other pure-phrasing
 *     intrinsics) to `role=generic`, where naming is PROHIBITED: the browser
 *     discards `aria-label` outright. See `prohibitedNamingHostViolations`.
 * 12. A `<Tooltip>` never wraps a `disabled` child. A disabled native button
 *     dispatches no pointer events and takes no focus, so BOTH of Radix's
 *     open routes are dead and the refusal sentence inside reaches nobody.
 *     See `tooltipOverDisabledViolations`.
 * 13. Prose on `bg-panel-raised` never uses a text token the contrast table
 *     marks inadmissible there. The table in `src/theme/proseAdmission.ts`
 *     measures admission in both themes; the scanner checks the rendered
 *     class stack rather than assuming that every text token is safe. See
 *     `elevatedProseViolations`.
 * 14. A dimension is spelled `W × H`, never with an ASCII `x` between the two
 *     numbers. The tree carried 31 ASCII sites against 38 Unicode ones, and both
 *     spellings inside one file 400 lines apart, so every author had a coin flip
 *     to lose. `src/lib/shell/copyFormat.ts` holds the one formatter.
 * 15. A before-and-after, and a menu path, use `→` and never `->`.
 * 16. A computed count is never followed by a bare plural noun. "1 groups, 1
 *     text layers" shipped in the Layers panel's status ariaLabel, four lines
 *     from that same file's correct helper. `countNoun` is the helper; the noun
 *     list is the population the tree actually renders.
 * 17. Copy modules use the terms people see in the editor, with no internal
 *     implementation vocabulary or HTTP status codes in the prose.
 * 18. A button is never natively disabled by its own busy flag. A focused
 *     button that becomes `disabled` drops keyboard focus to the page, so a
 *     busy control stays mounted with `aria-disabled` and refuses the click
 *     (`busyRefusal`). A busy flag is any identifier the same file sets with
 *     `setX(true)`. See `busyDisabledViolations`.
 * 19. A bounded `<DraftNumberInput>` passes `onClamp`, so a typed number moved
 *     to its bounds is explained (`ClampNotice`) rather than silently replaced.
 *     See `silentClampViolations`.
 *
 * Rules 14, 16, 18 and 19 carry a two-way ratchet of their own (rule 15 needs none: it
 * landed at zero). What those record are identifiers — cache keys, a GL program
 * name, mask digests, search aliases — not copy.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

import { appNameRule, DESKTOP_NAME_KEPT, NAME_KEPT } from './brand/nameRule';
import { brandedFiles } from './brand/words';
import { openCleanFiles, type CleanFiles } from './clean-files';

import { contrastRatio } from '@/lib/platform/appearance';

import { inadmissibleProseTokens } from '@/theme/proseAdmission';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Violations, Rules and Comment Blanking   — The two shapes every rule produces, the Rule interface, and the comment blanking a skipComments rule reads through.
//   2. Token and Palette Vocabulary             — What tailwind.config.js can and cannot compile: bare var() tokens, palette hues, and the two patterns built from them.
//   3. The Line Rules and the Copy Backlog      — Rules 1-6, 8, 9 and 14-16 as data, plus COPY_SPLIT_BACKLOG, the two-way ratchet rules 14-16 share.
//   4. Class Text Expansion                     — Resolving a className expression back to the literal text Tailwind will see, which every AST rule below needs.
//   5. Rule 7: Semantic Action Fills            — Raw accent and danger fills that carry label text, resolved through the expander rather than guessed from the line.
//   6. Rule 10: Dead Colour Utilities           — Colour utilities naming a colour the theme never declares, which Tailwind compiles to nothing at all.
//   7. Rule 11: Prohibited Naming Hosts         — Accessible names on roleless intrinsics, where ARIA 1.2 makes the browser discard the name outright.
//   8. Rule 12: Tooltips Over Disabled Children — Refusal sentences handed to a tooltip nothing can open, with the per-site signal-set exemption.
//   9. Rule 13: Prose on an Elevated Surface    — Text tokens the contrast table marks inadmissible on bg-panel-raised, and rule 13's own backlog ratchet.
//  10. Rule 16's AST Arm: an Adjective Between the Count and the Noun — Counted plurals the line arm cannot see because a modifier sits between the count and the noun, with their own backlog ratchet.
//  11. Rule 17: Internal Terms in Copy Modules — Check literal copy without matching comments or machine keys.
//  12. Rules 18 and 19: Busy Buttons and Silent Clamps — Buttons natively disabled by their own busy flag, and bounded draft fields with no clamp notice, each with its own backlog ratchet.
//  13. Collection and Entrypoint                — Running every rule over the tree, de-duplicating, and the CLI that reports what is left.
// Search for "── N." to jump. Readers that parse this file as text: check-ui-contract.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Violations, Rules and Comment Blanking ────────────────────────────────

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
  /** Directories whose strings cannot render as copy for this rule. */
  excludeDirectories?: readonly string[];
  /**
   * Skip lines that are comment prose. Only rule 5 sets this: the two files
   * that document the dead-class defect quote the class they are warning
   * about, and a guard that cannot be written about is a guard nobody
   * explains. A comment emits no CSS, so skipping them costs nothing.
   */
  skipComments?: boolean;
  /**
   * This rule's own per-file backlog: an EXACT expected count per file, checked
   * both ways. Only rules 14-16 carry one. It is per rule and not shared, so
   * "rule 15 is clean" stays a true statement when rule 15 runs alone.
   */
  backlog?: Readonly<Record<string, number>>;
}

const SEMANTIC_ACTION_RULE =
  'raw accent/danger fills may not carry label text. Use action/danger-action for actions, ' +
  'or an accent/danger surface with primary text for semantic state.';

const RAW_STATE_FILL = /(?<![\w-])(?:[\w-]+:)*bg-(?:accent|danger)(?![\w-])/;
const VISIBLE_LABEL_TEXT = /(?<![\w-])(?:[\w-]+:)*text-(?:white|primary|secondary|muted)(?![\w-])/;

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

/**
 * Rule 9 — the two dead spellings of the field-border token.
 *
 * `tailwind.config.js` maps `--border-control` under the name `control`, so
 * the one utility Tailwind emits is `.border-control`. Both other spellings
 * read perfectly in a diff and emit NOTHING: the element keeps Preflight's
 * `border-color: #e5e7eb`, which is a near-white hairline on the dark chrome
 * and invisible on the light one.
 *
 * Both misspellings are reachable by an author who reads the CSS custom property
 * (`--border-control`) rather than the config key, which is why the tree carried
 * 20 of them against 48 correct sites before the key was renamed to `control`.
 * Rule 10 would also catch them, but only as "not a colour" — this one names the
 * repair.
 */
export const DEAD_CONTROL_BORDER_RULE =
  'the field-border token is spelled `border-control`. `border-control-border` and '
  + '`border-border-control` emit no CSS at all, so the control falls back to Preflight\'s '
  + '#e5e7eb hairline instead of --border-control.';

export const DEAD_CONTROL_BORDER_PATTERN =
  /(?<![\w-])border-(?:control-border|border-control)(?![\w-])/;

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

/**
 * Blank the tail of every `//` comment, preserving line numbers and columns.
 *
 * `COMMENT_LINE` only skips a line that STARTS as a comment, and
 * `blankBlockComments` only handles `/* … *\/`. That left the trailing comment —
 * `'edge-detect': spatial(() => 2), // 3x3 Sobel` — visible to every
 * `skipComments` rule, and the trailing comment is exactly where an author
 * explains a spelling in the very notation the rule bans.
 *
 * It tracks quotes so a `//` inside a string (a URL, a path) is left alone. A
 * template literal that opens on this line and closes on a later one leaves the
 * scanner "inside a string" to end of line, which blanks nothing — the safe
 * direction: a missed comment costs a false positive nobody sees, while blanking
 * live code would hide a real violation.
 */
export function blankLineComments(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      let quote: string | null = null;
      for (let i = 0; i < line.length; i += 1) {
        const character = line[i];
        if (quote !== null) {
          if (character === '\\') { i += 1; continue; }
          if (character === quote) quote = null;
          continue;
        }
        if (character === "'" || character === '"' || character === '`') { quote = character; continue; }
        if (character === '/' && line[i + 1] === '/') return line.slice(0, i) + ' '.repeat(line.length - i);
      }
      return line;
    })
    .join('\n');
}

/** Everything a `skipComments` rule must not read: both comment forms, blanked in place. */
export function blankComments(source: string): string {
  return blankLineComments(blankBlockComments(source));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// ── 2. Token and Palette Vocabulary ──────────────────────────────────────────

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

// ── 3. The Line Rules and the Copy Backlog ───────────────────────────────────

const TSX_ONLY = ['.ts', '.tsx'] as const;

/**
 * Rule 14 — an ASCII `x` standing between two numbers, where `×` belongs.
 *
 * Four shapes, and the exclusions are the whole design:
 *
 * - `' x '` as its own literal, the `a + ' x ' + b` concatenation idiom.
 * - `+ 'x' +` with a `+` on BOTH sides. One side is not enough: the tree's one
 *   correct ASCII `x` is `'-' + scaleText + 'x'` at `src/lib/export/exportSizePresets.ts`,
 *   a FILENAME suffix (`-2x`), and it has no trailing `+`. That is why this rule
 *   needs no file exemption to spare it.
 * - `}x${` and `}x9`, the template-literal forms, and `} x {`, the JSX-text form
 *   (`<span>{w} x {h}</span>`) — the shape the SHAPE1 landing gate found in the
 *   Export dialog after the string-literal sweep had reached zero.
 * - a bare `9x9`, which must not be preceded by a word character, a `$` or a `-`.
 *   The `-` is what keeps command ids (`editor.tool-options.picker.sample-3x3`)
 *   and asset filenames (`selfie_multiclass_256x256.tflite`) out: an id is a
 *   contract every stored recipe references, and renaming one to satisfy a copy
 *   rule would break them. `(?!0x)` keeps hex literals out for the same reason.
 *
 * A bare `'x'` never fires: it is an axis key (`['x', 'y']`) far more often than
 * it is a separator, and the two-sided `+` form catches the separator anyway.
 */
export const DIMENSION_SEPARATOR_RULE =
  'a dimension is `W × H`, not `W x H`. Use dimensionText (or gridText for an N×N sample grid) '
  + 'from @/lib/shell/copyFormat. An ASCII `x` between numbers is a filename, never copy.';

export const DIMENSION_SEPARATOR_PATTERN =
  /['"] x ['"]|\+\s*['"]x['"]\s*\+|\}\s*x\s*\$\{|\}\s*x\s*\d+(?![\d\w]|\s*=)|\}\s*x\s*\{|(?<![\w$-])(?!0x)\d+\s*x\s*(?:\d|\$\{)/;

/**
 * Rule 15 — the ASCII arrow.
 *
 * `->` is not an operator in TypeScript, so a plain line match needs no
 * string-literal guard and still covers JSX text, where a string-only rule would
 * miss `<p>before -> after</p>`. The one exclusion is `-->`: `openRaster.ts`
 * scans for the XML comment terminator, which is a parser token, not prose.
 */
export const ASCII_ARROW_RULE =
  'a before-and-after and a menu path use `→`, not `->`. Use arrowText from @/lib/shell/copyFormat.';

export const ASCII_ARROW_PATTERN = /(?<!-)->/;

/**
 * Rule 16 — a computed count followed by a bare plural noun.
 *
 * The population is the plural nouns this tree renders after a count. Two
 * decisions narrow it:
 *
 * - The count must be COMPUTED — `${…}`, `.toString() + '`, or a JSX expression
 *   (`{n} targets`, which the string-only shapes could not see; a `=` after the
 *   noun is a JSX prop, not prose, and a `-` is a Tailwind class). A literal digit in
 *   a fixed sentence ("Up to 6 requests", "A design council seats 1 to 5 roles")
 *   is correct English that can never become 1, and flagging it would have made
 *   this rule mostly false positives.
 * - `stops` is deliberately NOT in the list. An exposure stop is a unit of
 *   measure that takes fractional values (`0.5 stops`), so it is not a countable
 *   noun and `countNoun`, which floors, would render it wrong.
 *
 * Its known limit, stated because the header promises no false POSITIVES and
 * says nothing about false negatives: it sees the BARE noun only. `+ ' nested
 * layers'` and `${n} reviewed steps` are just as naive and do not fire. Those
 * are a review rule, exactly as the header says of every judgment this file
 * declines to encode.
 */
const COUNTED_NOUNS = [
  'groups', 'layers', 'files', 'documents', 'steps', 'errors', 'commands', 'styles', 'turns',
  'edits', 'photos', 'targets', 'items', 'matches', 'projects', 'images', 'exports', 'methods',
  'recipes', 'attachments', 'roles', 'settings', 'families', 'tools', 'views', 'requests',
  'effects', 'fonts',
] as const;

export const BARE_PLURAL_RULE =
  'a count is followed by a bare plural noun, which reads "1 layers" at one. Use countNoun from '
  + '@/lib/shell/copyFormat; pass the plural explicitly when the noun does not take + s.';

export const BARE_PLURAL_PATTERN = new RegExp(
  String.raw`(?:\$\{[^}\n]+\}|\.toString\(\)\s*\+\s*'|\})\s?(?:` + COUNTED_NOUNS.join('|') + String.raw`)(?![-\w=])`,
);

/**
 * The copy rules' backlogs, measured 2026-09-15 on the tree that cleared the sweep.
 *
 * A file that rises fails, a file that drops below its number fails ("lower this to N"), and a file absent
 * from the map must be at zero. So they can only ratchet down.
 *
 * One map PER RULE rather than one shared map, so a single rule can be run and
 * reported on by itself; a shared map made every rule look dirty whenever it ran
 * without its siblings. Rule 15 has no map at all: the arrow sweep reached zero.
 *
 * Every entry is a string that is NOT copy and cannot be converted:
 *
 * - `agentSelectionScopedAdjustmentPlan.ts`, `assignmentFixtures.ts` — the
 *   `a8:W x H:…` mask digest and its fixture. That digest is a wire contract
 *   compared across a run; changing its bytes would invalidate every approval.
 * - `aiTreatmentCompanion.ts` — a dimensions map key.
 * - `paidPatchPrompt.ts` — the size the image model is told in its prompt. It is
 *   model input, not copy, and changing its bytes changes what every paid edit asks for.
 * - `generalImageProgramTask.ts` — the repair-finding strip line (`… px x… y… WxH`)
 *   sent to the planner beside the review strip. It is model input, not copy.
 * - `removalFloorTrigger.ts` — the local-hotspot escalation reason (`… at x,y WxH`).
 *   It is a telemetry/witness line read by the run log and the planner, never rendered.
 * - `handBuiltLookWords.ts` — the look-words normaliser folds `×` and `3x4` into one
 *   spelling (` x `) so typed words match; its output feeds matching, nothing renders it.
 * - `projectMethodSynthesis.ts` — the `W x H:digest` text a role raster digest is
 *   hashed from. The digest binds approved evidence, so its bytes are a contract.
 * - `layerSearch.ts`, `layerStylePicker.ts` — search-alias term lists. They push BOTH
 *   `N effect` and `N effects` on purpose, so either query finds the layer, and
 *   nothing renders them. `countNoun` would collapse them to one and break
 *   search for the other.
 * - `commandAliases.ts` — the same, for the other split. The two picker titles
 *   now read `3×3` and `5×5`, and no keyboard can type `×`, so the ASCII
 *   spellings have to stay in the never-rendered search VALUES or the commands
 *   become unfindable. This is the one place where the old spelling is the
 *   point.
 */
export const DIMENSION_SPLIT_BACKLOG: Readonly<Record<string, number>> = {
  'src/lib/automation/agent/creativePartner/assignmentFixtures.ts': 1,
  'src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts': 1,
  'src/lib/automation/generalImage/paidPatchPrompt.ts': 1,
  'src/lib/automation/generalImage/projectMethodSynthesis.ts': 1,
  'src/lib/automation/generalImage/sources/removalFloorTrigger.ts': 1,
  'src/automationRuntime/generalImage/generalImageProgramTask.ts': 1,
  'src/lib/automation/provider/aiTreatmentCompanion.ts': 1,
  'src/lib/command/commandAliases.ts': 3,
  'src/ui/projects/project-methods-lazy/handBuiltLookWords.ts': 1,
};

export const PLURAL_SPLIT_BACKLOG: Readonly<Record<string, number>> = {
  'src/lib/layer/layerStylePicker.ts': 1,
  'src/lib/layer/layerSearch.ts': 2,
  // Mean and median turns are decimal measures (`2.4 turns`), like stops: a
  // count helper that floors would render them wrong.
};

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
    // 14, 15, 16 — the three copy splits SHAPE1 closed. All three skip comments:
    // the place a banned spelling is most likely to appear in prose is the
    // comment explaining why it is banned, and several already do.
    {
      rule: DIMENSION_SEPARATOR_RULE,
      pattern: DIMENSION_SEPARATOR_PATTERN,
      // GPU identifiers, type declarations and test helpers never render copy.
      excludeDirectories: ['src/engine/', 'src/types/', 'src/test/'],
      extensions: TSX_ONLY,
      skipComments: true,
      backlog: DIMENSION_SPLIT_BACKLOG,
    },
    {
      // No backlog: the arrow sweep reached zero, so every hit is a defect.
      rule: ASCII_ARROW_RULE,
      pattern: ASCII_ARROW_PATTERN,
      extensions: TSX_ONLY,
      skipComments: true,
    },
    {
      rule: BARE_PLURAL_RULE,
      pattern: BARE_PLURAL_PATTERN,
      extensions: TSX_ONLY,
      skipComments: true,
      backlog: PLURAL_SPLIT_BACKLOG,
    },
    // 3 — the app's name written out.
    appNameRule(NAME_KEPT),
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
    // 7 — raw accents and state-danger hues are not action fills.
    // Their contrast is intentionally allowed to vary with the user's chosen
    // accent, while action tokens are pinned for white button labels.
    {
      rule: SEMANTIC_ACTION_RULE,
      pattern: /^(?=.*(?:^|\s|["'])((?:[\w-]+:)*bg-(?:accent|danger))(?=\s|["']|$))(?=.*(?:^|\s|["'])((?:[\w-]+:)*text-(?:white|primary|secondary|muted))(?=\s|["']|$)).*$/,
      extensions: TSX_ONLY,
      skipComments: true,
    },
    // 8 — binding document-precondition word order.
    {
      rule: 'document preconditions must say "Open or create", never "Create or open"',
      pattern: /Create or open a document/,
      extensions: TSX_ONLY,
    },
    // 9 — the two dead spellings of the field-border token.
    {
      rule: DEAD_CONTROL_BORDER_RULE,
      pattern: DEAD_CONTROL_BORDER_PATTERN,
      extensions: ['.ts', '.tsx', '.css'],
      skipComments: true,
    },
  ];
}

/**
 * JSX class expressions frequently split their stable label classes from a
 * ternary fill across lines. The line rules above stay useful for concise
 * diagnostics, but they cannot see that complete control. Parse each
 * `className` attribute and inspect its whole initializer so concatenated,
 * template, and conditional class expressions cannot escape rule 7.
 */
interface ClassBinding {
  declaration: ts.VariableDeclaration;
  initializer: ts.Expression;
  name: string;
  scope: ts.Node;
}

// ── 4. Class Text Expansion ──────────────────────────────────────────────────

/**
 * One parse and ONE walk per (file, text, script kind) in a collect run.
 *
 * Five AST rules read the same comment-blanked TSX text and two read the raw
 * source. Each rule is written as a {@link TreeVisitor}: what it does at one
 * node, and the state it hands that node's children. A collector parses each
 * distinct text once and runs every rule that reads it in a single preorder
 * walk ({@link walkTree}); a rule called on its own walks the same visitor over
 * its own parse, so both routes run identical per-node code in identical order.
 * Walks, not parses, were three quarters of the run before this.
 */
const SKIP_SUBTREE: unique symbol = Symbol('skip subtree');

interface TreeVisitor<S> {
  readonly root: S;
  /** The state this rule hands `node`'s children, or SKIP_SUBTREE to read nothing below it. */
  enter(node: ts.Node, state: S): S | typeof SKIP_SUBTREE;
}

/** One preorder walk of `sourceFile`, dispatching every node to every visitor still reading there. */
function walkTree(sourceFile: ts.SourceFile, visitors: ReadonlyArray<TreeVisitor<unknown>>): void {
  const count = visitors.length;
  const visit = (node: ts.Node, states: readonly unknown[]): void => {
    const next: unknown[] = new Array<unknown>(count);
    let reading = false;
    for (let index = 0; index < count; index += 1) {
      const state = states[index];
      const entered = state === SKIP_SUBTREE ? SKIP_SUBTREE : visitors[index]!.enter(node, state);
      next[index] = entered;
      if (entered !== SKIP_SUBTREE) reading = true;
    }
    if (reading) ts.forEachChild(node, (child) => { visit(child, next); });
  };
  visit(sourceFile, visitors.map(({ root }) => root));
}

function parseSource(file: string, text: string, kind?: ts.ScriptKind): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

/**
 * Expand a `className` expression into every class string it can reach.
 *
 * A control's classes are routinely split across a concatenation, a ternary and
 * a local `const`, so reading the attribute's own text sees only part of what
 * the element actually renders. This resolves same-file class constants
 * (nearest enclosing scope wins; the declaration must precede the use) and
 * returns one flat blob of text for a line-agnostic rule to inspect.
 *
 * KNOWN LIMIT, shared by every caller: a class list imported from another
 * module is out of reach, because this never leaves the file it was given. A
 * rule that must see those bytes has to be line-based instead.
 */
export function createClassTextExpander(sourceFile: ts.SourceFile): (node: ts.Node) => string {
  const bindings = collectClassBindings(sourceFile);
  return buildClassTextExpander(sourceFile, () => bindings);
}

function isSimpleClassInitializer(node: ts.Expression): boolean {
  if (
    ts.isStringLiteral(node)
    || ts.isNoSubstitutionTemplateLiteral(node)
    || ts.isTemplateExpression(node)
    || ts.isIdentifier(node)
  ) return true;
  if (ts.isParenthesizedExpression(node)) return isSimpleClassInitializer(node.expression);
  if (ts.isBinaryExpression(node)) {
    return isSimpleClassInitializer(node.left) && isSimpleClassInitializer(node.right);
  }
  if (ts.isConditionalExpression(node)) {
    return isSimpleClassInitializer(node.whenTrue) && isSimpleClassInitializer(node.whenFalse);
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.every((element) => (
      ts.isExpression(element) && isSimpleClassInitializer(element)
    ));
  }
  if (ts.isCallExpression(node)) {
    const isJoin = ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'join';
    const isClassHelper = ts.isIdentifier(node.expression)
      && ['clsx', 'classnames', 'classNames'].includes(node.expression.text);
    return isJoin || isClassHelper;
  }
  return false;
}

/** The class constant `node` declares, or null. */
function classBindingOf(node: ts.Node, sourceFile: ts.SourceFile): ClassBinding | null {
  if (
    !ts.isVariableDeclaration(node)
    || !ts.isIdentifier(node.name)
    || !node.initializer
    || !isSimpleClassInitializer(node.initializer)
    || !ts.isVariableDeclarationList(node.parent)
    || (node.parent.flags & ts.NodeFlags.Const) === 0
  ) return null;
  let scope: ts.Node = sourceFile;
  for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
    if (ts.isSourceFile(current) || ts.isBlock(current) || ts.isModuleBlock(current)) {
      scope = current;
      break;
    }
  }
  return { declaration: node, initializer: node.initializer, name: node.name.text, scope };
}

/** Every class constant in the file, in preorder. */
function collectClassBindings(sourceFile: ts.SourceFile): ClassBinding[] {
  const bindings: ClassBinding[] = [];
  const collect = (node: ts.Node): void => {
    const binding = classBindingOf(node, sourceFile);
    if (binding) bindings.push(binding);
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  return bindings;
}

/** The `const` keyword; a word boundary keeps `constant` in a line comment from forcing a full collection. */
const CONST_KEYWORD = /\bconst\b/;

/**
 * The expander a collector's fused walk uses: it learns class constants from
 * the walk itself instead of walking the tree a second time beforehand.
 *
 * A lookup at `use` reads only bindings declared before `use` whose scope holds
 * it. Every node that starts before the node the walk is at has been seen, so
 * what can be missing is a declaration inside the current node. A statement
 * inside a JSX element or attribute lives in a function body inside it, so such
 * a declaration is in scope at `use` only inside the attribute that holds `use`,
 * and its `const` keyword then lies between that attribute's start and `use`.
 * When that text holds `const`, or `use` lies past the current node, the
 * expander collects the whole file once and answers from that, so the result is
 * always the eager expander's.
 */
function walkClassTextExpander(sourceFile: ts.SourceFile): {
  visitor: TreeVisitor<true>;
  expand: (node: ts.Node) => string;
} {
  const seen: ClassBinding[] = [];
  let all = null as ClassBinding[] | null;
  let at: ts.Node = sourceFile;
  const text = sourceFile.text;
  const bindingsBefore = (use: ts.Node): readonly ClassBinding[] => {
    if (all) return all;
    const position = use.getStart(sourceFile);
    if (position <= at.getStart(sourceFile)) return seen;
    // A statement inside this node sits in a function body inside it, so a
    // declaration in scope at `use` sits in the attribute that holds `use`.
    let holder: ts.Node = use;
    while (holder !== at && !ts.isJsxAttribute(holder) && holder.parent) holder = holder.parent;
    if (position > at.getEnd() || CONST_KEYWORD.test(text.slice(holder.getStart(sourceFile), position))) {
      all = collectClassBindings(sourceFile);
      return all;
    }
    return seen;
  };
  return {
    visitor: {
      root: true,
      enter(node) {
        at = node;
        const binding = classBindingOf(node, sourceFile);
        if (binding) seen.push(binding);
        return true;
      },
    },
    expand: buildClassTextExpander(sourceFile, bindingsBefore),
  };
}

function buildClassTextExpander(
  sourceFile: ts.SourceFile,
  bindingsBefore: (use: ts.Node) => readonly ClassBinding[],
): (node: ts.Node) => string {
  const resolveClassBinding = (name: string, use: ts.Node): ClassBinding | null => {
    const usePosition = use.getStart(sourceFile);
    const candidates = bindingsBefore(use).filter((binding) => (
      binding.name === name
      && binding.declaration.getStart(sourceFile) < usePosition
      && binding.scope.getStart(sourceFile) <= usePosition
      && binding.scope.getEnd() >= usePosition
    ));
    candidates.sort((left, right) => {
      const leftSpan = left.scope.getEnd() - left.scope.getStart(sourceFile);
      const rightSpan = right.scope.getEnd() - right.scope.getStart(sourceFile);
      return leftSpan - rightSpan
        || right.declaration.getStart(sourceFile) - left.declaration.getStart(sourceFile);
    });
    return candidates[0] ?? null;
  };
  const expandedClassText = (
    node: ts.Node,
    seen = new Set<ts.VariableDeclaration>(),
  ): string => {
    const parts = [node.getText(sourceFile)];
    const appendConstant = (child: ts.Node): void => {
      if (ts.isIdentifier(child)) {
        const binding = resolveClassBinding(child.text, child);
        if (binding && !seen.has(binding.declaration)) {
          const nextSeen = new Set(seen);
          nextSeen.add(binding.declaration);
          parts.push(expandedClassText(binding.initializer, nextSeen));
          return;
        }
      }
      ts.forEachChild(child, appendConstant);
    };
    ts.forEachChild(node, appendConstant);
    return parts.join(' ');
  };
  return expandedClassText;
}

// ── 5. Rule 7: Semantic Action Fills ────────────────────────────────────────

/** The fill and text a JSX element inherits, and whether only its JSX children are read. */
interface FillContext {
  readonly fill: boolean;
  readonly text: boolean;
  readonly childrenOnly: boolean;
}

const FILL_CONTEXTS: readonly FillContext[] = [false, true].flatMap((fill) => [false, true].flatMap((text) => (
  [false, true].map((childrenOnly) => ({ fill, text, childrenOnly }))
)));

function fillContext(fill: boolean, text: boolean, childrenOnly: boolean): FillContext {
  return FILL_CONTEXTS[(fill ? 4 : 0) + (text ? 2 : 0) + (childrenOnly ? 1 : 0)]!;
}

/**
 * Rule 7 at one node. A JSX element passes its fill and text down to its JSX
 * children only: neither its own attributes nor a self-closing element's are
 * read, so markup inside an attribute expression is outside this rule.
 */
function semanticActionFillVisitor(
  file: string,
  source: string,
  sourceFile: ts.SourceFile,
  expandedClassText: (node: ts.Node) => string,
  violations: Violation[],
): TreeVisitor<FillContext> {
  type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
  const classInitializer = (opening: Opening): { node: ts.JsxAttribute; text: string } | null => {
    for (const property of opening.attributes.properties) {
      if (
        ts.isJsxAttribute(property)
        && ts.isIdentifier(property.name)
        && property.name.text === 'className'
        && property.initializer
      ) {
        return { node: property, text: expandedClassText(property.initializer) };
      }
    }
    return null;
  };
  const report = (node: ts.Node): void => {
    const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const excerpt = source.split('\n')[start.line]?.trim().slice(0, 120) ?? 'className';
    violations.push({
      file,
      line: start.line + 1,
      rule: SEMANTIC_ACTION_RULE,
      excerpt,
    });
  };
  const hasVisibleText = (element: ts.JsxElement): boolean => element.children.some((child) => {
    if (ts.isJsxText(child)) return child.text.trim().length > 0;
    if (ts.isJsxElement(child)) return hasVisibleText(child);
    if (ts.isJsxExpression(child) && child.expression) {
      return !ts.isJsxElement(child.expression)
        && !ts.isJsxFragment(child.expression)
        && child.expression.kind !== ts.SyntaxKind.NullKeyword
        && child.expression.kind !== ts.SyntaxKind.TrueKeyword
        && child.expression.kind !== ts.SyntaxKind.FalseKeyword;
    }
    return false;
  });
  const inspectOpening = (
    opening: Opening,
    inheritedFill: boolean,
    inheritedText: boolean,
    containsVisibleText: boolean,
  ): { fill: boolean; text: boolean } => {
    const initializer = classInitializer(opening);
    const ownFill = initializer ? RAW_STATE_FILL.test(initializer.text) : false;
    const ownText = initializer ? VISIBLE_LABEL_TEXT.test(initializer.text) : false;
    const sameElementPair = ownFill && ownText;
    const inheritedPair = containsVisibleText
      && ((ownFill && inheritedText) || (ownText && inheritedFill));
    if (sameElementPair || inheritedPair) {
      report(initializer?.node ?? opening);
    }
    return { fill: inheritedFill || ownFill, text: inheritedText || ownText };
  };
  return {
    root: fillContext(false, false, false),
    enter(node, context) {
      if (
        context.childrenOnly
        && (ts.isJsxOpeningElement(node) || ts.isJsxClosingElement(node)
          || ts.isJsxOpeningFragment(node) || ts.isJsxClosingFragment(node))
      ) return SKIP_SUBTREE;
      if (ts.isJsxElement(node)) {
        const inner = inspectOpening(node.openingElement, context.fill, context.text, hasVisibleText(node));
        return fillContext(inner.fill, inner.text, true);
      }
      if (ts.isJsxSelfClosingElement(node)) {
        inspectOpening(node, context.fill, context.text, false);
        return SKIP_SUBTREE;
      }
      if (ts.isJsxFragment(node)) return fillContext(context.fill, context.text, true);
      return context.childrenOnly ? fillContext(context.fill, context.text, false) : context;
    },
  };
}

/** Runs one comment-blanked-TSX rule visitor per `.tsx` file, each over its own parse. */
function eachBlankedTsx(
  files: ReadonlyArray<{ file: string; source: string }>,
  visitorFor: (
    file: string,
    source: string,
    sourceFile: ts.SourceFile,
    expandedClassText: (node: ts.Node) => string,
  ) => TreeVisitor<unknown> | null,
): void {
  for (const { file, source } of files) {
    if (!file.endsWith('.tsx')) continue;
    const sourceFile = parseSource(file, blankBlockComments(source), ts.ScriptKind.TSX);
    let expander = null as ((node: ts.Node) => string) | null;
    const expandedClassText = (node: ts.Node): string => {
      expander ??= createClassTextExpander(sourceFile);
      return expander(node);
    };
    const visitor = visitorFor(file, source, sourceFile, expandedClassText);
    if (visitor) walkTree(sourceFile, [visitor]);
  }
}

export function semanticActionFillViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
): Violation[] {
  const violations: Violation[] = [];
  eachBlankedTsx(files, (file, source, sourceFile, expand) => (
    semanticActionFillVisitor(file, source, sourceFile, expand, violations)
  ));
  return violations;
}

// ── 6. Rule 10: Dead Colour Utilities ───────────────────────────────────────

/**
 * Colour names that resolve no matter which family they are written under,
 * because Tailwind defines them itself rather than reading them from the theme.
 */
export const BASE_COLOR_KEYWORDS = ['inherit', 'current', 'transparent', 'black', 'white'] as const;

/** A regex that can never match; the families below that take only colours. */
const NO_KEYWORDS = /(?!)/;

/**
 * Tailwind's own non-colour utilities, per colour family (rule 10).
 *
 * `bg-`, `text-`, `border-` and friends are not colour namespaces — each is
 * shared with a pile of unrelated utilities (`bg-cover`, `text-center`,
 * `border-dashed`). The rule below flags a colour-family class whose name the
 * build cannot resolve to a colour, so it needs to know which names are a
 * different utility rather than a broken colour.
 *
 * These tables are deliberately WIDER than what `src/` uses today. An
 * over-tight table does not fail safely: it fails `npm run verify` on the next
 * lane that reaches for a legitimate Tailwind utility nobody happened to have
 * used yet. Every entry here is a documented Tailwind 3 utility.
 *
 * Names that begin with a digit (`text-2xl`, `border-2`, `ring-offset-4`)
 * never reach these tables: the rule only inspects names that start with a
 * lowercase letter, which is also why arbitrary values (`bg-[#fff]`) are
 * outside its scope entirely.
 */
export const COLOR_FAMILY_KEYWORDS: Readonly<Record<string, RegExp>> = {
  bg: /^(?:none|cover|contain|auto|top|bottom|center|left|right|(?:left|right)-(?:top|bottom)|repeat|no-repeat|repeat-[xy]|repeat-(?:round|space)|fixed|local|scroll|clip-(?:border|padding|content|text)|origin-(?:border|padding|content)|blend-[a-z][a-z-]*|gradient-to-(?:tl|tr|bl|br|[trbl])|opacity-\d+)$/,
  text: /^(?:xs|sm|base|lg|xl|left|center|right|justify|start|end|ellipsis|clip|wrap|nowrap|balance|pretty|opacity-\d+)$/,
  border: /^(?:[xytrbles](?:-\d+)?|solid|dashed|dotted|double|hidden|none|collapse|separate|spacing-(?:[xy]-)?[\w.]+|opacity-\d+)$/,
  // `reverse` on its own is `divide-x-reverse` seen after the axis has been
  // taken as part of the family name.
  divide: /^(?:[xy](?:-\d+|-reverse)?|reverse|solid|dashed|dotted|double|none|opacity-\d+)$/,
  ring: /^(?:inset|offset-\d+|opacity-\d+)$/,
  'ring-offset': /^opacity-\d+$/,
  outline: /^(?:none|solid|dashed|dotted|double|hidden|offset-\d+)$/,
  from: NO_KEYWORDS,
  via: NO_KEYWORDS,
  to: NO_KEYWORDS,
  placeholder: /^opacity-\d+$/,
  caret: NO_KEYWORDS,
  accent: /^auto$/,
  decoration: /^(?:solid|double|dotted|dashed|wavy|auto|from-font|slice|clone)$/,
  shadow: /^(?:sm|md|lg|xl|inner|none|raised|floating|dialog|thumb)$/,
  fill: /^none$/,
  stroke: /^none$/,
};

export const DEAD_COLOR_UTILITY_RULE =
  'this colour utility names a colour the build cannot resolve, so Tailwind emits no CSS for it '
  + 'and the element keeps whatever it inherited (or Preflight\'s #e5e7eb border). Use a name from '
  + 'the `colors` map in tailwind.config.js — note that the Tailwind name is NOT the CSS custom '
  + 'property name: `--bg-panel` is `bg-panel`, `--text-primary` is `text-primary`.';

/** One colour-family class: family, then a name that starts with a letter. */
const COLOR_UTILITY_CLASS =
  /^(bg|text|border(?:-[xytrbles])?|divide(?:-[xy])?|ring(?:-offset)?|outline|from|via|to|placeholder|caret|accent|decoration|shadow|fill|stroke)-([a-z][a-z\d-]*)$/;

/** `hover:`, `data-[state=open]:`, `[&>svg]:` — any chain of them. */
const VARIANT_PREFIX = /^(?:(?:[a-z][\w-]*(?:-\[[^\]\s]*\])?|\[[^\]\s]*\]):)+/;

/** A trailing opacity modifier; rule 5 owns whether that modifier is legal. */
const OPACITY_MODIFIER = /\/[\w.%-]+$/;

/** `amber-300` and friends: a real, emitted colour. Rule 6 judges its theme fitness. */
const SHADED_PALETTE_HUE = new RegExp(`^(?:${TAILWIND_PALETTE_HUES.join('|')})-\\d{2,3}$`);

/**
 * Colour-family classes in one expanded `className` blob that name nothing.
 *
 * Splitting on `,` is deliberately absent: `transition-[background,border-color]`
 * would otherwise hand back `border-color` as if it were a class of its own.
 * Tailwind arbitrary values cannot contain a space, so a whitespace split keeps
 * them intact and the bracket test below drops them whole.
 */
export function deadColorUtilityNames(
  classText: string,
  resolvableColors: ReadonlySet<string>,
): string[] {
  const dead: string[] = [];
  for (const raw of classText.split(/[\s'"`{}()+?;]+/)) {
    if (raw.length === 0) continue;
    const token = raw.replace(VARIANT_PREFIX, '').replace(OPACITY_MODIFIER, '');
    // Arbitrary values and arbitrary properties are outside the rule's scope:
    // whatever is inside the brackets is CSS, not a theme name.
    if (token.includes('[') || token.includes(']')) continue;
    // Rule 9 already names the repair for these two, with the right spelling.
    if (DEAD_CONTROL_BORDER_PATTERN.test(token)) continue;
    const match = COLOR_UTILITY_CLASS.exec(token);
    if (!match) continue;
    const family = match[1] ?? '';
    const name = match[2] ?? '';
    if (resolvableColors.has(name)) continue;
    // A palette hue always carries a shade (`amber-300`). Rule 6 decides
    // whether it belongs in a theme-aware surface; it is not a dead class.
    if (SHADED_PALETTE_HUE.test(name)) continue;
    const keywords = COLOR_FAMILY_KEYWORDS[family.replace(/-[a-z]$/, '')] ?? NO_KEYWORDS;
    if (keywords.test(name)) continue;
    if (!dead.includes(token)) dead.push(token);
  }
  return dead;
}

/**
 * Rule 10 — colour utilities the build cannot resolve (the derived rule).
 *
 * Rule 5 catches a class that emits no CSS because Tailwind cannot split an
 * opaque `var()` into channels. This catches the other half of that family:
 * a class that emits no CSS because the *name* is not a colour the theme
 * declares. Four shapes of it had accumulated, all of them invisible in review
 * because they read as perfectly ordinary Tailwind:
 *
 *   - the CSS custom property's own name after the family — `bg-bg-panel`,
 *     `text-text-primary`, `border-border-control`, `ring-offset-bg-app`;
 *   - the config key written the wrong way round — `border-control-border`;
 *   - a name nobody ever declared — `bg-surface`, `ring-focus`.
 *
 * The resolvable set is derived, not maintained: it is the `colors` map in
 * `tailwind.config.js` plus Tailwind's own base colours and palette. Only the
 * per-family NON-colour keyword tables are written by hand, and those describe
 * Tailwind, not this project.
 *
 * SCOPE: `className` attributes in `.tsx`, with same-file class constants
 * expanded into them. That is the boundary that makes the rule safe to run —
 * outside a `className`, `shadow-zone` and `ring-assist` and `outline-style`
 * are ordinary English and ordinary identifiers, and a name-based rule over
 * whole lines reports every one of them.
 */
export function deadColorUtilityViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
  configSource: string,
): Violation[] {
  const resolvableColors = resolvableColorNames(configSource);
  const violations: Violation[] = [];
  eachBlankedTsx(files, (file, source, sourceFile, expand) => (
    deadColorUtilityVisitor(file, source, sourceFile, expand, resolvableColors, violations)
  ));
  return violations;
}

function resolvableColorNames(configSource: string): ReadonlySet<string> {
  return new Set<string>([
    ...bareVarColorTokens(configSource),
    ...BASE_COLOR_KEYWORDS,
  ]);
}

/** Rule 10 at one node. */
function deadColorUtilityVisitor(
  file: string,
  source: string,
  sourceFile: ts.SourceFile,
  expandedClassText: (node: ts.Node) => string,
  resolvableColors: ReadonlySet<string>,
  violations: Violation[],
): TreeVisitor<true> {
  return {
    root: true,
    enter(node) {
      if (
        ts.isJsxAttribute(node)
        && ts.isIdentifier(node.name)
        && node.name.text === 'className'
        && node.initializer
      ) {
        const dead = deadColorUtilityNames(expandedClassText(node.initializer), resolvableColors);
        if (dead.length > 0) {
          const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          const text = source.split('\n')[start.line]?.trim() ?? 'className';
          violations.push({
            file,
            line: start.line + 1,
            rule: DEAD_COLOR_UTILITY_RULE,
            excerpt: `${dead.join(' ')} — ${text.slice(0, 100)}`,
          });
        }
      }
      return true;
    },
  };
}

// ── 7. Rule 11: Prohibited Naming Hosts ─────────────────────────────────────

/**
 * Intrinsics ARIA 1.2 maps to `role=generic`, where naming is PROHIBITED.
 *
 * Every name in this set is an element with no native semantics of its own: a
 * generic container (`div`, `span`) or a pure phrasing wrapper (`b`, `em`,
 * `code`, `time`, `abbr`, …). A user agent exposes each as `role=generic`, and
 * the ARIA 1.2 name-prohibition means the accessibility layer DISCARDS any
 * `aria-label` or `aria-labelledby` on it. The element is exposed unnamed.
 *
 * The set is deliberately narrower than "everything without a role". Anything
 * whose native role permits naming stays out of it, because for those elements
 * an `aria-label` is correct and common:
 *   - list and description structures — `ul`, `ol`, `li`, `dl`, `dt`, `dd`;
 *   - landmarks and sections — `section`, `header`, `footer`, `nav`, `aside`,
 *     `main`, `form`, `figure`, `table`;
 *   - graphics and embeds — `canvas`, `img`, `svg`, `video`, `audio`, `iframe`;
 *   - every interactive element — `button`, `a`, `input`, `select`,
 *     `textarea`, `summary`, `dialog`.
 * `figcaption` IS in the set: it is `role=generic` like the rest, even though
 * `figure` around it is not.
 */
export const NAME_PROHIBITED_INTRINSICS: ReadonlySet<string> = new Set([
  'div', 'span', 'p', 'pre', 'b', 'i', 'em', 'strong', 'code', 'small', 'sub',
  'sup', 'mark', 'time', 'var', 'samp', 'kbd', 'q', 'abbr', 'bdi', 'bdo',
  'data', 'ins', 'del', 'figcaption',
]);

export const PROHIBITED_NAMING_HOST_RULE =
  'this accessible name rides on a host that may not carry one. ARIA 1.2 maps a roleless '
  + 'div/span/p/pre to role=generic, where naming is PROHIBITED, so the browser discards the '
  + 'aria-label and exposes the element unnamed — jsdom does not implement the prohibition, so '
  + 'a getByLabelText passes on exactly the markup that fails in a browser. Give the host a role '
  + 'that permits naming (`role="group"` for a named container, `role="img"` for a glyph), or '
  + 'adopt the StatusBar pattern: aria-hidden the abbreviated readout and put the sentence in a '
  + 'sibling `<span className="sr-only">`, which no role prohibits.';

/**
 * Rule 11 — accessible names on hosts that cannot carry them.
 *
 * This is the naming counterpart of rules 5 and 10: an attribute that reads
 * perfectly in review and reaches no user. The tree had accumulated 48 of
 * them, including a focusable Tab stop in the Layers panel whose every child
 * was `aria-hidden`, so a keyboard user landed on a stop that announced
 * nothing at all.
 *
 * SCOPE: `.tsx` only, and only an element whose tag is a lowercase intrinsic in
 * {@link NAME_PROHIBITED_INTRINSICS}. A capitalised tag is a component, whose
 * props are not DOM attributes; a tag outside the set has a native role that
 * permits naming.
 *
 * TWO DELIBERATE SKIPS, both in service of this script's standing
 * zero-known-false-positives bar:
 *   - an element that already carries a `role` attribute, whatever its value —
 *     the author has made a choice and only they know whether it is the right
 *     one; and
 *   - an element carrying a `{...spread}`, because the spread may itself supply
 *     the role and this rule does not do dataflow.
 *
 * WHY IT CANNOT FIRE ON ITS OWN DOCUMENTATION. Rules 5 and 9 needed
 * `skipComments`/{@link blankBlockComments} because a line regex cannot tell a
 * banned class in prose from one in a `className`. This rule needs no such
 * escape: it is an AST rule, so the parser classifies commented-out markup as
 * trivia and no JSX node is ever created for it. It still reads
 * `blankBlockComments(source)` so its reported line numbers line up with the
 * two sibling className rules on a file that mixes both. And `walk()` scans
 * only `src/**` excluding tests, so this rule's own comment — which lives in
 * `scripts/` — is outside its population by construction.
 */
export function prohibitedNamingHostViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
): Violation[] {
  const violations: Violation[] = [];
  eachBlankedTsx(files, (file, source, sourceFile) => (
    prohibitedNamingHostVisitor(file, source, sourceFile, violations)
  ));
  return violations;
}

/** Rule 11 at one node. */
function prohibitedNamingHostVisitor(
  file: string,
  source: string,
  sourceFile: ts.SourceFile,
  violations: Violation[],
): TreeVisitor<true> {
  return {
    root: true,
    enter(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sourceFile);
        if (NAME_PROHIBITED_INTRINSICS.has(tag)) {
          let named: ts.JsxAttribute | null = null;
          let excused = false;
          for (const property of node.attributes.properties) {
            if (ts.isJsxSpreadAttribute(property)) {
              excused = true;
              continue;
            }
            if (!ts.isJsxAttribute(property) || !ts.isIdentifier(property.name)) continue;
            if (property.name.text === 'role') excused = true;
            if (property.name.text === 'aria-label' || property.name.text === 'aria-labelledby') {
              named = property;
            }
          }
          if (named && !excused) {
            const start = sourceFile.getLineAndCharacterOfPosition(named.getStart(sourceFile));
            const text = source.split('\n')[start.line]?.trim() ?? `<${tag}>`;
            violations.push({
              file,
              line: start.line + 1,
              rule: PROHIBITED_NAMING_HOST_RULE,
              excerpt: `<${tag}> — ${text.slice(0, 100)}`,
            });
          }
        }
      }
      return true;
    },
  };
}


// ── 8. Rule 12: Tooltips Over Disabled Children ─────────────────────────────

export const TOOLTIP_OVER_DISABLED_RULE =
  'a disabled native button dispatches no pointer events and takes no focus, so Radix never '
  + 'opens this tooltip; use TooltipIconButton, or put the reason in the accessible name';

/**
 * `src/ui/primitives/TooltipIconButton.tsx` is the one legitimate `<Tooltip>` over a
 * `disabled=` child in the tree: its non-disabled branch forwards `disabled={disabled}`, which
 * is `false` there by construction, and its disabled branch is precisely the fix this rule
 * exists to point at — a `role="button"` span carrying `aria-disabled` and `tabIndex={0}`, which
 * keeps both of Radix's open routes alive. Skipping the file, rather than that one expression,
 * keeps the rule AST-only and out of dataflow.
 */
const TOOLTIP_OVER_DISABLED_SKIP_FILES: ReadonlySet<string> = new Set([
  'src/ui/primitives/TooltipIconButton.tsx',
]);

/** The props a child element uses to carry its accessible name. */
const ACCESSIBLE_NAME_ATTRIBUTES: ReadonlySet<string> = new Set(['aria-label', 'label']);

/**
 * Every identifier an attribute's expression reads — the signals it branches on.
 *
 * A property access contributes its ROOT object only (`ASK_ENTRY_COPY.legacyBusy` yields
 * `ASK_ENTRY_COPY`), and JSX tag names and attribute names contribute nothing, so a tooltip whose
 * content is markup is compared on the values it interpolates rather than on its wrapper.
 * Returns null when the attribute has no initializer, which is distinct from an empty set.
 */
function attributeSignals(attribute: ts.JsxAttribute | null): ReadonlySet<string> | null {
  if (!attribute?.initializer) return null;
  const signals = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) {
      visit(node.expression);
      return;
    }
    if (ts.isJsxAttribute(node)) {
      if (node.initializer) visit(node.initializer);
      return;
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      for (const property of node.attributes.properties) visit(property);
      return;
    }
    if (ts.isJsxClosingElement(node)) return;
    if (ts.isIdentifier(node)) {
      signals.add(node.text);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(attribute.initializer);
  return signals;
}

/**
 * Rule 12 — refusal sentences handed to a tooltip nothing can open.
 *
 * Round 5 made "a refusal is an answer, not an absence" binding. `Tooltip.tsx` renders
 * `<TooltipPrimitive.Trigger asChild>{children}</...>` with zero handling of `disabled`, and
 * `IconButton` spreads `{...props}` onto a native `<button>`, so `disabled` reaches the DOM
 * unchanged. A disabled native button fires no pointer events and is not focusable, which closes
 * both routes Radix opens a tooltip on. Twenty-six computed refusal sentences reached nobody —
 * not by mouse, not by keyboard, not by touch.
 *
 * THE ONE EXEMPTION, and why it is not an allowlist. The rule string offers two remedies, and
 * the second is "put the reason in the accessible name". A site has taken it when the child's
 * `aria-label` / `label` expression reads EVERY identifier the tooltip's `content` expression
 * reads: a name that branches on the same signals the tooltip branches on carries the same
 * answer, and a name that ignores one of them cannot. `content={reason ?? 'Queue another export
 * size'}` over `aria-label={reason ? 'Add size. ' + reason : undefined}` is exempt; the same
 * tooltip over a name that never mentions `reason` is not. This is checked per site rather than
 * written down per file, so it cannot rot the way a file list can, and it is falsifiable by
 * mutation: delete the reason from the name and the signal set shrinks and the rule fires.
 *
 * A tooltip whose `content` is a bare string literal reads no signals at all, and the empty set is
 * a subset of everything — so it is excluded from the exemption explicitly. A constant sentence
 * over a disabled child is unreachable no matter what the name says, which makes it a true
 * positive, and nothing about the name can prove otherwise.
 *
 * ITS KNOWN LIMIT, stated plainly because this script's header promises zero false POSITIVES and
 * says nothing about false negatives: it compares identifier sets, not meanings. A name that
 * mentions the same variables without actually spelling out the refusal passes. That residue is a
 * review rule, exactly as the header says of every judgment this file declines to encode.
 *
 * WHY IT CANNOT FIRE ON ITS OWN DOCUMENTATION: like rule 11 this is an AST rule, so commented-out
 * markup is trivia and no JSX node is created for it; and `walk()` scans only `src/**`, while this
 * comment lives in `scripts/`.
 */
export function tooltipOverDisabledViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
): Violation[] {
  const violations: Violation[] = [];
  eachBlankedTsx(files, (file, source, sourceFile) => (
    tooltipOverDisabledVisitor(file, source, sourceFile, violations)
  ));
  return violations;
}

/** Rule 12 at one node; null for the one file the rule skips. */
function tooltipOverDisabledVisitor(
  file: string,
  source: string,
  sourceFile: ts.SourceFile,
  violations: Violation[],
): TreeVisitor<true> | null {
  if (TOOLTIP_OVER_DISABLED_SKIP_FILES.has(file.replaceAll('\\', '/'))) return null;
  return {
    root: true,
    enter(node) {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(sourceFile) === 'Tooltip') {
        let content: ts.JsxAttribute | null = null;
        for (const property of node.openingElement.attributes.properties) {
          if (!ts.isJsxAttribute(property) || !ts.isIdentifier(property.name)) continue;
          if (property.name.text === 'content') content = property;
        }
        const contentSignals = attributeSignals(content);

        for (const child of node.children) {
          const element = ts.isJsxElement(child)
            ? child.openingElement
            : ts.isJsxSelfClosingElement(child) ? child : null;
          if (!element) continue;

          let disabled: ts.JsxAttribute | null = null;
          let accessibleName: ts.JsxAttribute | null = null;
          for (const property of element.attributes.properties) {
            if (!ts.isJsxAttribute(property) || !ts.isIdentifier(property.name)) continue;
            if (property.name.text === 'disabled') disabled = property;
            if (ACCESSIBLE_NAME_ATTRIBUTES.has(property.name.text)) accessibleName = property;
          }
          if (!disabled) continue;

          // `disabled={false}` is a literal non-refusal: nothing is ever greyed out here.
          const initializer = disabled.initializer;
          const isLiteralFalse = Boolean(
            initializer
            && ts.isJsxExpression(initializer)
            && initializer.expression
            && initializer.expression.kind === ts.SyntaxKind.FalseKeyword,
          );
          if (isLiteralFalse) continue;

          // The reason already rides the accessible name — see the exemption above.
          const nameSignals = attributeSignals(accessibleName);
          if (
            contentSignals
            && contentSignals.size > 0
            && nameSignals
            && [...contentSignals].every((signal) => nameSignals.has(signal))
          ) continue;

          const start = sourceFile.getLineAndCharacterOfPosition(element.getStart(sourceFile));
          const text = source.split('\n')[start.line]?.trim() ?? '<Tooltip>';
          violations.push({
            file,
            line: start.line + 1,
            rule: TOOLTIP_OVER_DISABLED_RULE,
            excerpt: `<${element.tagName.getText(sourceFile)} disabled> — ${text.slice(0, 100)}`,
          });
        }
      }
      return true;
    },
  };
}


// ── 9. Rule 13: Prose on an Elevated Surface ────────────────────────────────

export const ELEVATED_PROSE_RULE =
  'this text token is not admissible for prose on bg-panel-raised. The measured table in '
  + 'src/theme/proseAdmission.ts must admit the pair in both themes at the 4.5 AA floor. '
  + 'Use an admitted text token, or give the element its own background.';

/**
 * A descendant that paints its own background is no longer on the raised surface, so the stack
 * resets there. `bg-hover` and `bg-active` are deliberately absent: they wash OVER the raised
 * surface rather than replacing it, and a row that is raised at rest is still raised.
 */
const OWN_BACKGROUND_UTILITIES: ReadonlySet<string> = new Set([
  'bg-input', 'bg-panel', 'bg-app', 'bg-canvas', 'bg-black', 'bg-white',
  'bg-danger-surface', 'bg-accent-surface', 'bg-transparent',
]);

/** Whether `classText` emits `token` UNPREFIXED by any Tailwind variant. */
function emitsBareUtility(classText: string, token: string): boolean {
  return new RegExp("(^|[\\s'\"`])" + token + "(?=[\\s'\"`]|$)").test(classText);
}

/**
 * Walk the rendered class stack and reject prose tokens not admitted in both themes.
 * A descendant with its own background resets the surface; decorative aria-hidden glyphs
 * and variant-prefixed utilities are outside this prose check. There are no exemptions:
 * Graphite lifts every raised pair over AA, and a future regression must repair its users.
 */
export function elevatedProseViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
): Violation[] {
  const violations: Violation[] = [];
  const banned = inadmissibleProseTokens('bg-panel-raised');
  eachBlankedTsx(files, (file, source, sourceFile, expand) => (
    elevatedProseVisitor(file, source, sourceFile, expand, banned, violations)
  ));
  return violations;
}

/** Rule 13 at one node: the state is whether the node sits on the raised surface. */
function elevatedProseVisitor(
  file: string,
  source: string,
  sourceFile: ts.SourceFile,
  classTextOf: (node: ts.Node) => string,
  banned: readonly string[],
  violations: Violation[],
): TreeVisitor<boolean> {
  return {
    root: false,
    enter(node, onRaised) {
      let raised = onRaised;
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const element = ts.isJsxElement(node) ? node.openingElement : node;
        // The expander takes a className INITIALIZER. Handing it the element
        // would return the element's whole subtree text, so every ancestor
        // would appear to emit every class any descendant carries.
        let classInitializer: ts.Expression | ts.JsxExpression | ts.StringLiteral | null = null;
        for (const property of element.attributes.properties) {
          if (
            ts.isJsxAttribute(property)
            && ts.isIdentifier(property.name)
            && property.name.text === 'className'
            && property.initializer
          ) classInitializer = property.initializer;
        }
        const classText = classInitializer ? classTextOf(classInitializer) : '';

        if (emitsBareUtility(classText, 'bg-panel-raised')) {
          raised = true;
        } else if ([...OWN_BACKGROUND_UTILITIES].some((bg) => emitsBareUtility(classText, bg))) {
          raised = false;
        }

        const hidden = element.attributes.properties.some((property) => (
          ts.isJsxAttribute(property)
          && ts.isIdentifier(property.name)
          && property.name.text === 'aria-hidden'
        ));

        if (raised && !hidden) {
          for (const token of banned) {
            if (!emitsBareUtility(classText, token)) continue;
            const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
            const text = source.split('\n')[start.line]?.trim() ?? token;
            violations.push({
              file,
              line: start.line + 1,
              rule: ELEVATED_PROSE_RULE,
              excerpt: `${token} on bg-panel-raised — ${text.slice(0, 100)}`,
            });
            break;
          }
        }
      }
      return raised;
    },
  };
}

// ── 10. Rule 16's AST Arm: an Adjective Between the Count and the Noun ───────

/**
 * Rule 16's second arm — the counted noun that is not the first word.
 *
 * The line arm above sees only the BARE noun: `${n} layers` fires, `${n} nested
 * layers` does not, and the rule's own comment said so. The English defect is
 * identical — "1 nested layers" — so the miss is a hole, not a judgment.
 *
 * This arm reads the TEXT RUN that follows a computed count (a template span, a
 * `… + ' …'` concatenation, a JSX `{expr}` child) and flags a COUNTED_NOUNS
 * plural in the first three words when everything before it is an adjective or
 * participle. A word from STOP_WORDS in front of the noun means the count is no
 * longer counting it — `${n} of the layers` is a subset, not a quantity — so the
 * run is dropped at the first one.
 *
 * It requires at least one word before the noun ON PURPOSE: the zero-word case
 * IS the line arm, which is fast and is what `PLURAL_SPLIT_BACKLOG` counts. The
 * two arms therefore never report the same site, and this one carries its own
 * two-way backlog so rule 16 can still be run and reported on alone.
 */
export const BARE_PLURAL_AST_RULE =
  'a count is followed by an adjective and a bare plural noun, which reads "1 nested layers" at '
  + 'one. Use countNoun from @/lib/shell/copyFormat; pass the plural explicitly when the noun '
  + 'does not take + s.';

/**
 * Words that end the run: after one of these the plural is no longer what the
 * count counts (`${n} of the layers`, `${n} per 100 documents`).
 */
const BARE_PLURAL_STOP_WORDS: ReadonlySet<string> = new Set([
  'a', 'all', 'an', 'and', 'any', 'at', 'both', 'by', 'each', 'for', 'from', 'in', 'into', 'more',
  'of', 'on', 'or', 'other', 'out', 'per', 'than', 'that', 'the', 'these', 'this', 'those', 'to',
  'up', 'with', 'within',
]);

/**
 * The concatenation arm's left-hand shape. `a + b + ' Linked files stay…'` is a
 * sentence, not a count, so this arm asks the left operand to LOOK like a
 * number before it reads the literal beside it.
 */
const COUNT_EXPRESSION = /(?:\.toString\(\)|\.length|(?:count|total|size|remaining|index)s?)$/iu;

/** How far past the count a noun may sit and still be the thing being counted. */
const BARE_PLURAL_AST_REACH = 3;

/**
 * The counted plural in a text run, or null. The run must begin at a word
 * boundary (`${w}px wide` is a unit, not a sentence), and the noun must not be
 * the first word — that case belongs to the line arm.
 */
export function countedPluralAfterAdjectives(run: string): string | null {
  if (!/^\s/u.test(run)) return null;

  // Only the run's first CLAUSE counts. Any punctuation — a comma, a `·`, a
  // digit, a `(` — ends the phrase the count governs, so `${n} views · listed
  // steps only` must not hand `steps` to the count of views.
  const clause = /^[\sA-Za-z'-]+/u.exec(run)?.[0] ?? '';
  // Split on a hyphen-KEEPING boundary so a Tailwind class cannot donate a
  // noun: `items-center` is one word here, and one word that is not `items`.
  const words = clause.trim().split(/[^A-Za-z'-]+/u).filter(Boolean);
  const reach = Math.min(words.length, BARE_PLURAL_AST_REACH);

  for (let index = 0; index < reach; index += 1) {
    const word = words[index]!.toLowerCase();
    if (BARE_PLURAL_STOP_WORDS.has(word)) return null;
    if (!(COUNTED_NOUNS as readonly string[]).includes(word)) continue;
    return index === 0 ? null : word;
  }

  return null;
}

/**
 * Rule 16's AST backlog. Same two-way ratchet as every other backlog here: a
 * file that rises fails, a file that drops below its number fails, and a file
 * absent from the map must be at zero.
 */
export const BARE_PLURAL_AST_BACKLOG: Readonly<Record<string, number>> = {
  // A search-alias list, exactly as `PLURAL_SPLIT_BACKLOG` records for the line
  // arm: it pushes `N style` AND `N layer styles` on purpose so either query
  // finds the layer, and nothing renders them.
  'src/lib/layer/layerSearch.ts': 1,
  // `mean 2.4 proven edits` is a decimal measure, like the mean turns the line
  // arm's backlog already records here. `countNoun` floors, so it would print
  // the wrong number.
  // `N of M layer styles presets visible`: the counted noun is `presets`, which
  // the file already inflects — `layer styles` is the modifier in front of it.
  'src/ui/panels/AdjustPanel.tsx': 1,
};

/**
 * Whether this text sits in a branch a `=== 1` test already chose.
 *
 * `n === 1 ? '1 saved project' : n + ' saved projects'` is CORRECT English
 * written the long way, and it is by far the commonest shape here — flagging it
 * would make the arm mostly noise. A count comparison anywhere up the
 * conditional or `if` chain enclosing the literal is taken as that author's
 * singular handling, whichever branch the literal is in.
 */
const SINGULAR_BRANCH_TEST = /(?:[=!]==?\s*1\b|\b1\s*[=!]==?|[<>]=?\s*1\b|\blength\s*[<>]=?\s*1\b)/u;

function guardedBySingularBranch(node: ts.Node): boolean {
  for (let cursor: ts.Node | undefined = node; cursor; cursor = cursor.parent) {
    const condition = ts.isConditionalExpression(cursor)
      ? cursor.condition
      : ts.isIfStatement(cursor) ? cursor.expression : null;
    if (condition && SINGULAR_BRANCH_TEST.test(condition.getText())) return true;
  }
  return false;
}

/**
 * Whether a source can hold a rule-16 AST site, read on the raw text before
 * parsing it. A superset test: it may keep a file with no site, never skip one.
 *
 * A site is literal text (a string, template or JSX text run) in which one or
 * two words and then a COUNTED_NOUNS word follow whitespace, every word made
 * of `[A-Za-z'-]` and separated only by whitespace (the clause
 * `countedPluralAfterAdjectives` reads stops at anything else). Literal text
 * appears in the source as written, except for escapes: `\n` `\t` and friends
 * cook to whitespace, `\'` to a quote inside a word, and `\u`, `\x`, octal,
 * line continuations and `&#` entities could spell any letter. So the source
 * must show that shape with escaped whitespace and quotes allowed, or carry an
 * escape that could spell a letter, or it is skipped. A quote may follow the
 * noun: in the source it is the literal's closing delimiter.
 */
const BARE_PLURAL_SEPARATOR = String.raw`(?:\s|\\[ntrvfb])`;
const BARE_PLURAL_RAW_SITE = new RegExp(
  `${BARE_PLURAL_SEPARATOR}(?:(?:[A-Za-z'-]|\\\\['"\x60])+${BARE_PLURAL_SEPARATOR}+){1,${(BARE_PLURAL_AST_REACH - 1).toString()}}`
  + `(?:${COUNTED_NOUNS.join('|')})(?![A-Za-z-])`,
  'i',
);
const BARE_PLURAL_LETTER_ESCAPE = /\\(?:u|x|[0-7]|\r|\n|\u2028|\u2029)|&#/;

export function barePluralMayMatch(source: string): boolean {
  return BARE_PLURAL_LETTER_ESCAPE.test(source) || BARE_PLURAL_RAW_SITE.test(source);
}

/** Rule 16's AST arm across a run: per-file hits against the backlog, then the ratchet. */
function barePluralTally(): {
  visitor: (file: string, source: string, sourceFile: ts.SourceFile, found: Violation[]) => TreeVisitor<true>;
  settle: (file: string, found: readonly Violation[]) => void;
  finish: () => Violation[];
} {
  const violations: Violation[] = [];
  const counts = new Map<string, number>();
  return {
    visitor: (file, source, sourceFile, found) => {
      const flag = (run: string, node: ts.Node): void => {
        const noun = countedPluralAfterAdjectives(run);
        if (noun === null) return;
        if (guardedBySingularBranch(node)) return;
        const position = node.getStart(sourceFile);
        const start = sourceFile.getLineAndCharacterOfPosition(position);
        found.push({
          file,
          line: start.line + 1,
          rule: BARE_PLURAL_AST_RULE,
          excerpt: `${noun} — ${(source.split('\n')[start.line] ?? run).trim().slice(0, 100)}`,
        });
      };
      return {
        root: true,
        enter(node) {
          // `${expr} nested layers` — the literal that FOLLOWS each span's expression.
          if (ts.isTemplateExpression(node)) {
            for (const span of node.templateSpans) flag(span.literal.text, span.literal);
          }
          // `count.toString() + ' nested layers'` — a literal added to an expression.
          if (
            ts.isBinaryExpression(node)
            && node.operatorToken.kind === ts.SyntaxKind.PlusToken
            && ts.isStringLiteral(node.right)
            && !ts.isStringLiteral(node.left)
            && COUNT_EXPRESSION.test(node.left.getText(sourceFile).trim())
          ) flag(node.right.text, node.right);
          // `{count} selected layers` — the JSX text after an expression child.
          if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
            node.children.forEach((child, index) => {
              if (!ts.isJsxText(child)) return;
              const previous = node.children[index - 1];
              if (!previous || !ts.isJsxExpression(previous) || !previous.expression) return;
              flag(child.text, child);
            });
          }
          return true;
        },
      };
    },
    settle: (file, found) => {
      counts.set(file, found.length);
      const allowed = BARE_PLURAL_AST_BACKLOG[file] ?? 0;
      if (found.length > allowed) violations.push(...found.slice(allowed));
    },
    finish: () => {
      for (const [file, allowed] of Object.entries(BARE_PLURAL_AST_BACKLOG)) {
        const seen = counts.get(file);
        if (seen === undefined || seen >= allowed) continue;
        violations.push({
          file,
          line: 1,
          rule: `BARE_PLURAL_AST_BACKLOG records ${allowed.toString()} site(s) here and only ${seen.toString()} remain. `
            + `Lower this entry to ${seen.toString()} (or delete it at zero) in the same commit that cleared them.`,
          excerpt: `backlog ratchet: ${allowed.toString()} recorded, ${seen.toString()} found`,
        });
      }
      return violations;
    },
  };
}

function rawScriptKind(file: string): ts.ScriptKind {
  return file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

export function barePluralAfterAdjectiveViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
): Violation[] {
  const tally = barePluralTally();
  for (const { file, source } of files) {
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    const found: Violation[] = [];
    if (barePluralMayMatch(source)) {
      const sourceFile = parseSource(file, source, rawScriptKind(file));
      walkTree(sourceFile, [tally.visitor(file, source, sourceFile, found)]);
    }
    tally.settle(file, found);
  }
  return tally.finish();
}

// ── 11. Rule 17: Internal Terms in Copy Modules ───────────────────────────────

const COPY_MODULE = /(?:^|\/)(?:copy|[^/]*Copy)\.tsx?$/i;
const INTERNAL_COPY_TERM = /\b(?:workers?|digests?|checksums?|GPU(?:[’']s)?[^.!?\n]{0,45}\btextures?|HTTP[-\s]+[45]\d{2}|status(?: code)?\s+[45]\d{2}|409(?!\s*(?:px\b|×|%|bytes?\b)))\b/i;
const MACHINE_COPY_TOKEN = /^[@\w]+(?:[-./:][\w@]+)+$/;

/** Rule 17 at one node. */
function internalCopyTermVisitor(file: string, sourceFile: ts.SourceFile, violations: Violation[]): TreeVisitor<true> {
  return {
    root: true,
    enter(node) {
      if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
        // A matching property name or a machine key never forms part of the sentence.
        const key = (ts.isPropertyAssignment(node.parent) || ts.isPropertySignature(node.parent)) && node.parent.name === node;
        const copy = ts.isTemplateExpression(node)
          ? [node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)].join(' ')
          : node.text;
        const match = !key && !MACHINE_COPY_TOKEN.test(copy) ? INTERNAL_COPY_TERM.exec(copy) : null;
        if (match) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          violations.push({
            file,
            line: line + 1,
            rule: 'copy modules must use plain language for internal implementation terms and HTTP errors',
            excerpt: match[0],
          });
        }
      }
      return true;
    },
  };
}

// ── 12. Rules 18 and 19: Busy Buttons and Silent Clamps ──────────────────────

export const BUSY_DISABLED_RULE =
  'a focused button that becomes natively disabled drops keyboard focus to the page. Keep it mounted '
  + 'with aria-disabled and refuse the click (busyRefusal in src/ui/primitives/busyRefusal.ts).';

export const SILENT_CLAMP_RULE =
  'the field moves a typed number to its bounds without saying why. Pass onClamp and show ClampNotice.';

/**
 * Rule 18 stays out of the paths another session is converting on its own
 * schedule (session R: the recorded Ask cards, the project methods screen and
 * the project run automation). Its sites there are that session's to move, and
 * a backlog entry here would make every one of its conversions a two-session
 * edit. Delete an entry to put that path under the guard.
 */
export const BUSY_DISABLED_EXCLUDED_PATHS: readonly string[] = [
  'src/ui/panels/recorded-lazy/',
  'src/ui/projects/recorded-lazy/',
  'src/ui/projects/project-methods-lazy/ProjectRoleMethods.tsx',
  'ProjectRunAutomation',
];

/** Whether rule 18 reads `file`: shipping TSX under `src/ui/`, minus the excluded paths. */
export function busyDisabledInScope(file: string): boolean {
  if (!file.startsWith('src/ui/') || !file.endsWith('.tsx') || /\.test\.tsx$/.test(file)) return false;
  const name = file.slice(file.lastIndexOf('/') + 1);
  return !BUSY_DISABLED_EXCLUDED_PATHS.some((path) => (
    path.includes('/') ? file.startsWith(path) : name.startsWith(path)
  ));
}

/**
 * Rule 18's backlog, measured 2026-12-14 at main 49f1fc3ba1, after every busy
 * sweep (Ask, methods, automation, projects) had landed: 44 sites in 8 files. Same
 * two-way ratchet as rule 16's AST arm: a file that rises fails, a file that
 * drops below its number fails, and a file absent from the map must be at zero.
 */
export const BUSY_DISABLED_BACKLOG: Readonly<Record<string, number>> = {
  'src/ui/automation/agentRun/generalImage/collection/CollectionTask.tsx': 1,
  'src/ui/automation/agentRun/project/ProjectSeriesReview.tsx': 2,
  'src/ui/creativeStudio/CreativeStudioRoot.tsx': 1,
  'src/ui/hosted/HostedAccessGateImpl.tsx': 1,
};

/** Rule 19's backlog. Both clamp sweeps took it to zero before the rule landed, so every hit is a defect. */
export const SILENT_CLAMP_BACKLOG: Readonly<Record<string, number>> = {};

/** One rule's per-file count against its backlog across a run, then the ratchet's other direction. */
function backlogRatchet(name: string, backlog: Readonly<Record<string, number>>): {
  settle: (file: string, found: readonly Violation[]) => void;
  finish: () => Violation[];
} {
  const violations: Violation[] = [];
  const counts = new Map<string, number>();
  return {
    settle: (file, found) => {
      counts.set(file, found.length);
      const allowed = backlog[file] ?? 0;
      if (found.length > allowed) violations.push(...found.slice(allowed));
    },
    finish: () => {
      for (const [file, allowed] of Object.entries(backlog)) {
        const seen = counts.get(file);
        if (seen === undefined || seen >= allowed) continue;
        violations.push({
          file,
          line: 1,
          rule: `${name} records ${allowed.toString()} site(s) here and only ${seen.toString()} remain. `
            + `Lower this entry to ${seen.toString()} (or delete it at zero) in the same commit that cleared them.`,
          excerpt: `backlog ratchet: ${allowed.toString()} recorded, ${seen.toString()} found`,
        });
      }
      return violations;
    },
  };
}

function jsxAttributeNamed(element: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | null {
  for (const property of element.attributes.properties) {
    if (ts.isJsxAttribute(property) && ts.isIdentifier(property.name) && property.name.text === name) return property;
  }
  return null;
}

function siteAt(file: string, source: string, sourceFile: ts.SourceFile, node: ts.Node, rule: string): Violation {
  const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { file, line: line + 1, rule, excerpt: (source.split('\n')[line] ?? '').trim().slice(0, 120) };
}

/**
 * Rule 18 at one node. A busy setter can sit anywhere in the file, before or
 * after the button, so the walk collects both halves and `found` is decided
 * once the walk is over (`resolve`).
 */
function busyDisabledVisitor(file: string, source: string, sourceFile: ts.SourceFile): {
  visitor: TreeVisitor<true>;
  resolve: () => Violation[];
} {
  const busyFlags = new Set<string>();
  const candidates: Array<{ attribute: ts.JsxAttribute; names: ReadonlySet<string> }> = [];
  return {
    visitor: {
      root: true,
      enter(node) {
        if (
          ts.isCallExpression(node)
          && ts.isIdentifier(node.expression)
          && /^set[A-Z]/.test(node.expression.text)
          && node.arguments.length === 1
          && node.arguments[0]!.kind === ts.SyntaxKind.TrueKeyword
        ) {
          const setter = node.expression.text;
          busyFlags.add(setter.charAt(3).toLowerCase() + setter.slice(4));
        }
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const tag = node.tagName.getText(sourceFile);
          const attribute = tag === 'button' || tag.endsWith('Button') ? jsxAttributeNamed(node, 'disabled') : null;
          const initializer = attribute?.initializer;
          if (
            attribute
            && initializer
            && ts.isJsxExpression(initializer)
            && initializer.expression
            && initializer.expression.kind !== ts.SyntaxKind.FalseKeyword
          ) {
            const names = new Set<string>();
            const collect = (child: ts.Node): void => {
              if (ts.isIdentifier(child)) names.add(child.text);
              ts.forEachChild(child, collect);
            };
            collect(initializer.expression);
            candidates.push({ attribute, names });
          }
        }
        return true;
      },
    },
    resolve: () => candidates
      .filter(({ names }) => [...names].some((name) => busyFlags.has(name)))
      .map(({ attribute }) => siteAt(file, source, sourceFile, attribute, BUSY_DISABLED_RULE)),
  };
}

/** Rule 19 at one node: a `<DraftNumberInput>` given bounds (or a spread that may carry them) and no `onClamp`. */
function silentClampVisitor(file: string, source: string, sourceFile: ts.SourceFile, found: Violation[]): TreeVisitor<true> {
  return {
    root: true,
    enter(node) {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
        && node.tagName.getText(sourceFile) === 'DraftNumberInput'
      ) {
        const bounded = node.attributes.properties.some((property) => ts.isJsxSpreadAttribute(property))
          || jsxAttributeNamed(node, 'min') !== null
          || jsxAttributeNamed(node, 'max') !== null;
        if (bounded && !jsxAttributeNamed(node, 'onClamp')) {
          found.push(siteAt(file, source, sourceFile, node, SILENT_CLAMP_RULE));
        }
      }
      return true;
    },
  };
}

/** Rule 18 alone over `files`, each over its own parse, against `backlog`. */
export function busyDisabledViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
  backlog: Readonly<Record<string, number>> = BUSY_DISABLED_BACKLOG,
): Violation[] {
  const ratchet = backlogRatchet('BUSY_DISABLED_BACKLOG', backlog);
  for (const { file, source } of files) {
    if (!busyDisabledInScope(file)) continue;
    const sourceFile = parseSource(file, blankBlockComments(source), ts.ScriptKind.TSX);
    const busy = busyDisabledVisitor(file, source, sourceFile);
    walkTree(sourceFile, [busy.visitor]);
    ratchet.settle(file, busy.resolve());
  }
  return ratchet.finish();
}

/** Rule 19 alone over `files`, each over its own parse, against `backlog`. */
export function silentClampViolations(
  files: ReadonlyArray<{ file: string; source: string }>,
  backlog: Readonly<Record<string, number>> = SILENT_CLAMP_BACKLOG,
): Violation[] {
  const ratchet = backlogRatchet('SILENT_CLAMP_BACKLOG', backlog);
  for (const { file, source } of files) {
    if (!file.endsWith('.tsx')) continue;
    const sourceFile = parseSource(file, blankBlockComments(source), ts.ScriptKind.TSX);
    const found: Violation[] = [];
    walkTree(sourceFile, [silentClampVisitor(file, source, sourceFile, found)]);
    ratchet.settle(file, found);
  }
  return ratchet.finish();
}

// ── 13. Collection and Entrypoint ────────────────────────────────────────────

/**
 * The AST rules, as data so the summary line cannot misreport them.
 *
 * It said "the three AST rules" while five ran — the count was written once and then two
 * more rules were added beside it. That is this round's own defect class in this script's
 * own output, so the number is now derived from the list that actually executes.
 */
const AST_RULE_COUNT = 9;

/**
 * Every AST rule over a run, one file at a time, in ONE walk per parsed text.
 *
 * A `.tsx` file's comment-blanked tree carries rules 7, 10, 11, 12, 13, 18
 * and 19 (and the class-constant collection the expander needs); its raw tree
 * carries the plural rule and, for a copy module, rule 17. A file with no block
 * comment has one text, so all nine ride one walk. Each rule keeps its own list, so the
 * lists come back in report order exactly as the rules called one by one would
 * produce them. Trees are dropped as soon as their file is done.
 */
function astRuleRun(configSource: string): {
  /** Reads one file; true when no rule found a site in it, backlogged sites included. */
  file: (file: string, source: string) => boolean;
  /** Takes a file already known to hold no site: every ratchet still learns that it has none. */
  clean: (file: string) => void;
  finish: () => Violation[][];
} {
  const resolvableColors = resolvableColorNames(configSource);
  const banned = inadmissibleProseTokens('bg-panel-raised');
  const fills: Violation[] = [];
  const deadColors: Violation[] = [];
  const namingHosts: Violation[] = [];
  const tooltips: Violation[] = [];
  const elevated: Violation[] = [];
  const copyTerms: Violation[] = [];
  const plural = barePluralTally();
  const busyRatchet = backlogRatchet('BUSY_DISABLED_BACKLOG', BUSY_DISABLED_BACKLOG);
  const clampRatchet = backlogRatchet('SILENT_CLAMP_BACKLOG', SILENT_CLAMP_BACKLOG);
  const reported = (): number => fills.length + deadColors.length + namingHosts.length + tooltips.length + elevated.length + copyTerms.length;

  return {
    clean: (file) => {
      if (file.endsWith('.tsx')) {
        if (busyDisabledInScope(file)) busyRatchet.settle(file, []);
        clampRatchet.settle(file, []);
      }
      if (/\.tsx?$/.test(file)) plural.settle(file, []);
    },
    file: (file, source) => {
      const before = reported();
      let backlogged = 0;
      const tsx = file.endsWith('.tsx');
      const script = tsx || file.endsWith('.ts');
      const readsPlural = script && barePluralMayMatch(source);
      const readsCopy = COPY_MODULE.test(file);
      const found: Violation[] = [];
      const rawVisitors = (sourceFile: ts.SourceFile): Array<TreeVisitor<unknown>> => [
        ...(readsPlural ? [plural.visitor(file, source, sourceFile, found)] : []),
        ...(readsCopy ? [internalCopyTermVisitor(file, sourceFile, copyTerms)] : []),
      ];

      let rawRead = false;
      if (tsx) {
        const scannable = blankBlockComments(source);
        const sourceFile = parseSource(file, scannable, ts.ScriptKind.TSX);
        const expander = walkClassTextExpander(sourceFile);
        const tooltip = tooltipOverDisabledVisitor(file, source, sourceFile, tooltips);
        const busy = busyDisabledInScope(file) ? busyDisabledVisitor(file, source, sourceFile) : null;
        const clamps: Violation[] = [];
        const visitors: Array<TreeVisitor<unknown>> = [
          expander.visitor,
          semanticActionFillVisitor(file, source, sourceFile, expander.expand, fills),
          deadColorUtilityVisitor(file, source, sourceFile, expander.expand, resolvableColors, deadColors),
          prohibitedNamingHostVisitor(file, source, sourceFile, namingHosts),
          ...(tooltip ? [tooltip] : []),
          elevatedProseVisitor(file, source, sourceFile, expander.expand, banned, elevated),
          ...(busy ? [busy.visitor] : []),
          silentClampVisitor(file, source, sourceFile, clamps),
        ];
        // The raw rules parse the raw text with the same kind; with no block
        // comment that is this very text, so they share this walk.
        if (scannable === source) {
          visitors.push(...rawVisitors(sourceFile));
          rawRead = true;
        }
        walkTree(sourceFile, visitors);
        if (busy) {
          const sites = busy.resolve();
          backlogged += sites.length;
          busyRatchet.settle(file, sites);
        }
        backlogged += clamps.length;
        clampRatchet.settle(file, clamps);
      }
      if (!rawRead && (readsPlural || readsCopy)) {
        const sourceFile = parseSource(file, source, rawScriptKind(file));
        walkTree(sourceFile, rawVisitors(sourceFile));
      }
      if (script) plural.settle(file, found);
      return backlogged + found.length === 0 && reported() === before;
    },
    finish: () => [
      fills, deadColors, namingHosts, tooltips, elevated, plural.finish(), copyTerms,
      busyRatchet.finish(), clampRatchet.finish(),
    ],
  };
}

function combineViolations(
  rules: readonly Rule[],
  files: ReadonlyArray<{ file: string; source: string }>,
  astRules: readonly Violation[][],
  known?: KnownLines,
): Violation[] {
  if (astRules.length !== AST_RULE_COUNT) {
    throw new Error(
      `check-ui-contract: ${astRules.length.toString()} AST rules run but AST_RULE_COUNT says `
      + `${AST_RULE_COUNT.toString()}. Update the constant in the same commit that adds or removes one.`,
    );
  }

  const combined = [
    ...collectViolations(rules, files, known),
    ...astRules.flat(),
  ];
  const seen = new Set<string>();
  return combined.filter((violation) => {
    const key = `${violation.file}:${violation.line}:${violation.rule}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function collectUiContractViolations(
  rules: readonly Rule[],
  files: ReadonlyArray<{ file: string; source: string }>,
  configSource: string = readTailwindConfigSource(),
  known?: CleanFiles,
): Violation[] {
  const run = recordedRun(configSource, known);
  for (const { file, source } of files) run.file(file, source);
  return combineViolations(rules, files, run.finish(), run.lines);
}

/** An AST run that takes files in `known` as read, and records there each file in which neither rule set finds a site. */
function recordedRun(configSource: string, known?: CleanFiles): { file: (file: string, source: string) => void; finish: () => Violation[][]; lines?: KnownLines } {
  const run = astRuleRun(configSource);
  if (!known) return run;
  const clean = new Set<string>();
  return {
    file: (file, source) => {
      if (known.has(file, source)) run.clean(file);
      else if (run.file(file, source)) clean.add(file);
    },
    finish: run.finish,
    lines: {
      skip: known.has,
      clean: (file, source) => { if (clean.has(file)) known.add(file, source); },
    },
  };
}

/** The record this checkout keeps for the shipping tree. It is valid for the rules of `buildRules` and nothing less. */
export const openShippingRecord = (): CleanFiles => openCleanFiles(ROOT, 'ui-contract', ['scripts/check-ui-contract.ts', 'tailwind.config.js']);

/**
 * `collectUiContractViolations` with the same result, yielding to the event
 * loop between files. The sync collector is one long call on the shipping tree,
 * long enough under load to starve a test worker's RPC heartbeat; the longest
 * step here is one file's parse and walk, then the line rules.
 */
export async function collectUiContractViolationsAsync(
  rules: readonly Rule[],
  files: ReadonlyArray<{ file: string; source: string }>,
  configSource: string = readTailwindConfigSource(),
  known?: CleanFiles,
): Promise<Violation[]> {
  const pause = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
  const run = recordedRun(configSource, known);
  for (const { file, source } of files) {
    await pause();
    run.file(file, source);
  }
  await pause();
  return combineViolations(rules, files, run.finish(), run.lines);
}

/** `skip`: the file is known to hold no line-rule site. `clean`: told of each file read that turned out to hold none. */
interface KnownLines {
  readonly skip: (file: string, source: string) => boolean;
  readonly clean: (file: string, source: string) => void;
}

export function collectViolations(
  rules: readonly Rule[],
  files: ReadonlyArray<{ file: string; source: string }>,
  known?: KnownLines,
): Violation[] {
  const violations: Violation[] = [];
  // Hits of a backlogged rule, held back until every file has been read: a
  // backlog is an exact count per file, so it cannot be decided line by line.
  const backlogged = new Map<Rule, Map<string, Violation[]>>();
  for (const rule of rules) if (rule.backlog) backlogged.set(rule, new Map());

  for (const { file, source } of files) {
    const extension = file.slice(file.lastIndexOf('.'));
    // Scan a copy with both comment forms blanked, so `skipComments` rules
    // cannot fire on prose. Line numbers and offsets are preserved, and the
    // ORIGINAL text is still used for the excerpt so a real violation reports
    // what the author actually wrote.
    for (const [rule, found] of backlogged) {
      if (rule.extensions.includes(extension) && !rule.excludeDirectories?.some((path) => file.startsWith(path))) found.set(file, []);
    }
    if (known?.skip(file, source)) continue;
    let sites = 0;
    const scannable = blankComments(source).split('\n');
    source.split('\n').forEach((text, i) => {
      const scanned = scannable[i] ?? text;
      for (const rule of rules) {
        if (!rule.extensions.includes(extension) || rule.excludeDirectories?.some((path) => file.startsWith(path))) continue;
        if (rule.skipComments && COMMENT_LINE.test(text)) continue;
        if (rule.pattern.test(rule.skipComments ? scanned : text)) {
          sites += 1;
          const violation = { file, line: i + 1, rule: rule.rule, excerpt: text.trim().slice(0, 120) };
          const found = backlogged.get(rule);
          if (found) found.get(file)?.push(violation);
          else violations.push(violation);
        }
      }
    });
    if (sites === 0) known?.clean(file, source);
  }

  for (const [rule, found] of backlogged) {
    const backlog = rule.backlog ?? {};
    for (const [file, hits] of found) {
      const allowed = backlog[file] ?? 0;
      if (hits.length > allowed) violations.push(...hits.slice(allowed));
    }

    // The ratchet's other direction, exactly as rule 13 does it: a file that has
    // dropped below its recorded number must lower it in the same commit, so the
    // map can never drift into a list of stale excuses.
    for (const [file, allowed] of Object.entries(backlog)) {
      const seen = found.get(file)?.length;
      if (seen === undefined || seen >= allowed) continue;
      violations.push({
        file,
        line: 1,
        rule: `this rule's backlog records ${allowed.toString()} site(s) here and only ${seen.toString()} remain. `
          + `Lower that entry to ${seen.toString()} (or delete it at zero) in the same commit that cleared them.`,
        excerpt: `backlog ratchet: ${allowed.toString()} recorded, ${seen.toString()} found`,
      });
    }
  }

  return violations;
}

export function readSourceFiles(repositoryRoot = ROOT, folder = 'src'): Array<{ file: string; source: string }> {
  return walk(join(repositoryRoot, folder)).map((full) => ({
    file: relative(repositoryRoot, full).replaceAll('\\', '/'),
    source: readFileSync(full, 'utf8'),
  }));
}

export function readTailwindConfigSource(): string {
  return readFileSync(TAILWIND_CONFIG, 'utf8');
}

export const CONTROL_FILL_CONTRAST_FLOOR = 1.3;

export const CONTROL_FILL_PAIRS = [
  ['app field', 'bg-panel-raised', 'bg-app'],
  ['panel inset', 'bg-input', 'bg-panel'],
  ['raised inset', 'bg-input', 'bg-panel-raised'],
  ['field on inset card', 'bg-panel', 'bg-input'],
  ['app segmented track', 'control-track-fill', 'bg-app'],
  ['selected segment on app track', 'bg-active', 'control-track-fill'],
  ['selected segment on inset track', 'bg-active', 'bg-input'],
  ['selected segment on raised track', 'bg-active', 'bg-panel'],
] as const;

export const ASK_CONTRAST_PAIRS = [
  ['Ask action label', 'on-ask-action', 'ask-action', 4.5],
  ['Ask hover action label', 'on-ask-action', 'ask-action-hover', 4.5],
  ['Ask tinted prose', 'text-primary', 'ask-muted', 4.5],
  ['Ask frame on panel', 'ask', 'bg-panel', 3],
  ['Ask frame on raised panel', 'ask', 'bg-panel-raised', 3],
  ['Ask frame on tint', 'ask', 'ask-muted', 3],
  ['Ask focus on tint', 'ask-hover', 'ask-muted', 3],
] as const;

/** Both themes keep Ask labels and frames legible independently of the personal accent. */
export function askContrasts(tokens: string): { failures: string[]; measurements: string[] } {
  // Top-level theme blocks only: an indented `:root` (the reduced-motion media block) carries no
  // colours and would re-measure the light pairs under a third label.
  const blocks = [...tokens.matchAll(/^:root(?:\[data-theme='light'\])?\s*\{([^}]+)\}/gm)];
  const base = new Map<string, string>();
  const failures: string[] = [];
  const measurements: string[] = [];
  blocks.forEach((block, index) => {
    for (const match of block[1].matchAll(/--([\w-]+):\s*(#[\da-f]{6});/gi)) base.set(match[1], match[2]);
    for (const [label, ink, fill, floor] of ASK_CONTRAST_PAIRS) {
      const ratio = contrastRatio(base.get(ink)!, base.get(fill)!);
      const name = (index === 0 ? 'dark ' : 'light ') + label;
      measurements.push(name + ' ' + ratio.toFixed(2) + ':1');
      if (ratio < floor) failures.push(name + ' is below ' + floor.toFixed(1) + ':1');
    }
  });
  return { failures, measurements };
}

/** ADR 0112 reserves 3:1 outlines for increased contrast and measures ordinary fill steps. */
export function graphiteControlContrasts(tokens: string, styles: string): { failures: string[]; measurements: string[] } {
  const dark = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf('}'));
  const value = (name: string): string => {
    const match = new RegExp('--' + name + ':\\s*(#[\\da-f]{6})', 'i').exec(dark);
    if (!match) throw new Error('Missing dark contrast token: ' + name);
    return match[1];
  };
  const failures: string[] = [];
  const measurements: string[] = [];
  for (const [label, fill, host] of CONTROL_FILL_PAIRS) {
    const ratio = contrastRatio(value(fill), value(host));
    measurements.push(label + ' ' + ratio.toFixed(2) + ':1');
    if (ratio < CONTROL_FILL_CONTRAST_FLOOR) failures.push(label + ' fill is below 1.30:1');
  }
  for (const host of ['bg-input', 'bg-panel', 'bg-panel-raised', 'bg-active']) {
    const ratio = contrastRatio(value('border-control'), value(host));
    measurements.push('increased contrast outline on ' + host + ' ' + ratio.toFixed(2) + ':1');
    if (ratio < 3) failures.push('increased contrast outline on ' + host + ' is below 3:1');
  }
  const more = styles.slice(styles.indexOf('@media (prefers-contrast: more)'));
  if (!more.includes('border-color: var(--border-control)')) failures.push('increased contrast must restore control outlines');
  if (!styles.includes('border-color: transparent;')) failures.push('ordinary controls must separate by fill');
  return { failures, measurements };
}

function run(): void {
  const ask = askContrasts(readFileSync(join(SRC, 'theme/tokens.css'), 'utf8'));
  console.log('Ask contrast: ' + ask.measurements.join('; '));
  if (ask.failures.length) throw new Error(ask.failures.join('\n'));
  const control = graphiteControlContrasts(
    readFileSync(join(SRC, 'theme/tokens.css'), 'utf8'),
    readFileSync(join(SRC, 'index.css'), 'utf8'),
  );
  console.log('Control contrast: ' + control.measurements.join('; '));
  if (control.failures.length) {
    throw new Error(control.failures.join('\n'));
  }
  const configSource = readTailwindConfigSource();
  const rules = buildRules(configSource);
  const known = openShippingRecord();
  const violations = collectUiContractViolations(rules, readSourceFiles(), configSource, known);
  known.save();
  violations.push(...collectViolations([appNameRule(DESKTOP_NAME_KEPT)], readSourceFiles(ROOT, 'desktop/src')));
  const { stale } = brandedFiles(file => readFileSync(join(ROOT, file), 'utf8'));
  if (stale.length) throw new Error(`${stale.join('\n')}\nFix: npm run brand -- --words`);

  if (violations.length > 0) {
    console.error(`check-ui-contract: ${violations.length} violation(s)\n`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}\n    rule: ${v.rule}\n    ${v.excerpt}\n`);
    }
    process.exit(1);
  }

  console.log(
    `check-ui-contract: clean (${rules.length.toString()} line rules plus `
    + `${AST_RULE_COUNT.toString()} AST rules over src/**/*.{ts,tsx,css}, tests excluded)`,
  );
}

// CLI entrypoint (vite-node scripts/check-ui-contract.ts). Vitest imports the
// pure pieces and drives them with fixtures instead.
if (!process.env.VITEST) run();
