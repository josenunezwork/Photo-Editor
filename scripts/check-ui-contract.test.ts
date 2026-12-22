import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';

import * as proseAdmission from '@/theme/proseAdmission';

const { CARRIES_PROSE, inadmissibleProseTokens } = proseAdmission;

import {
  graphiteControlContrasts,
  askContrasts,
  BARE_PLURAL_AST_BACKLOG,
  barePluralAfterAdjectiveViolations,
  BUSY_DISABLED_BACKLOG,
  BUSY_DISABLED_RULE,
  busyDisabledViolations,
  SILENT_CLAMP_BACKLOG,
  SILENT_CLAMP_RULE,
  silentClampViolations,
  type Rule,
  BASE_COLOR_KEYWORDS,
  COLOR_FAMILY_KEYWORDS,
  DEAD_COLOR_UTILITY_RULE,
  DEAD_CONTROL_BORDER_RULE,
  ELEVATED_PROSE_RULE,
  NAME_PROHIBITED_INTRINSICS,
  PROHIBITED_NAMING_HOST_RULE,
  TOOLTIP_OVER_DISABLED_RULE,
  elevatedProseViolations,
  deadColorUtilityNames,
  deadColorUtilityViolations,
  prohibitedNamingHostViolations,
  tooltipOverDisabledViolations,
  NON_CONFIG_ALPHA_UNSAFE_COLORS,
  bareVarColorTokens,
  blankBlockComments,
  blankLineComments,
  buildRules,
  collectViolations,
  collectUiContractViolations,
  collectUiContractViolationsAsync,
  fixedPaletteColorPattern,
  openShippingRecord,
  readSourceFiles,
  readTailwindConfigSource,
  semanticActionFillViolations,
  tokenAlphaModifierPattern,
  tokenAlphaModifierRule,
} from './check-ui-contract';

/**
 * Rule 5 is the interesting one and the reason this file exists.
 *
 * `bg-danger/10` and `border-accent/40` are not "slightly wrong" — Tailwind 3
 * cannot synthesise an alpha channel for a bare `var(--token)`, so the class
 * emits no CSS whatsoever and the element falls back to Preflight's `#e5e7eb`.
 * Roughly 340 of them had accumulated across `src/`, and three separate
 * user-visible defects (a "waiting on you" accent border, two rollback danger
 * cards, failed-run history rows) were all this one cause. They went unnoticed
 * because a literal palette colour — `bg-yellow-400/10` — *does* take the
 * modifier and looks identical in source.
 *
 * The sweep is a one-time fix; this rule is what stops it recurring. So the
 * cases below pin the rule's edges rather than restating it.
 */

const CONFIG_SOURCE = readTailwindConfigSource();
const TOKENS = bareVarColorTokens(CONFIG_SOURCE);
const RULE = tokenAlphaModifierRule(CONFIG_SOURCE);

// Both real-tree guards inspect the same bytes within this isolated test file.
// Keep their distinct regex/semantic evaluations and diagnostic assertions.
let shippingSources: ReturnType<typeof readSourceFiles> | undefined;
const readShippingSources = (): ReturnType<typeof readSourceFiles> =>
  shippingSources ??= readSourceFiles();

/** Files the same rules already read without finding a site; `has` holds only for the exact text and rules. */
let shippingRecord: ReturnType<typeof openShippingRecord> | undefined;
const readRecord = (): ReturnType<typeof openShippingRecord> => shippingRecord ??= openShippingRecord();

function fires(line: string, rule: Rule = RULE): boolean {
  return collectViolations([rule], [{ file: 'fixture.tsx', source: line }]).length === 1;
}

/**
 * Select a rule by its own text rather than by position.
 *
 * These lookups used to be `buildRules(...).at(-2)` and `.at(-1)`. Appending a
 * rule silently re-pointed them at the new rule, so the suites below would have
 * gone on passing while testing something else entirely. Throwing on anything
 * but an exact single match makes that failure loud instead.
 */
function ruleMatching(fragment: string): Rule {
  const matches = buildRules(CONFIG_SOURCE).filter((rule) => rule.rule.includes(fragment));
  if (matches.length !== 1) {
    throw new Error(
      `check-ui-contract.test: expected exactly one rule containing ${JSON.stringify(fragment)}, found ${matches.length}`,
    );
  }
  return matches[0]!;
}

describe('bareVarColorTokens', () => {
  it('reads the token names out of tailwind.config.js rather than a hardcoded list', () => {
    // The names the defect was actually found on, plus the surfaces that
    // replaced them. Asserting membership (not the whole set) keeps adding a
    // token from breaking this test for no reason.
    expect(TOKENS).toEqual(
      expect.arrayContaining([
        'accent',
        'accent-hover',
        'accent-muted',
        'accent-surface',
        'accent-veil',
        'danger',
        'danger-surface',
        'muted',
        'panel',
        'panel-raised',
        'primary',
        'success',
        'warn',
      ]),
    );
  });

  it('orders longest first so the alternation cannot match a token prefix', () => {
    const lengths = TOKENS.map((token) => token.length);
    expect(lengths).toEqual([...lengths].sort((a, b) => b - a));
  });

  it('throws rather than silently banning nothing when the config shape changes', () => {
    expect(() => bareVarColorTokens('export default { theme: {} };')).toThrow(/colors: \{/);
    expect(() => bareVarColorTokens("colors: {\n  black: '#000000',\n}")).toThrow(/no bare var/);
  });
});

describe('rule 5 — token colours never take an opacity modifier', () => {
  it('fires on the exact classes the sweep removed', () => {
    expect(fires('<div className="rounded border border-accent/40 p-2" />')).toBe(true);
    expect(fires('<div className="bg-danger/10" />')).toBe(true);
    expect(fires('return "border-danger/60 bg-danger/10 text-primary";')).toBe(true);
    expect(fires('<p className="text-accent/70">x</p>')).toBe(true);
  });

  it('fires through a variant prefix, an arbitrary variant, and a border side', () => {
    expect(fires('<div className="hover:bg-accent-muted/35" />')).toBe(true);
    expect(fires('<div className="data-[state=active]:bg-accent-muted/50" />')).toBe(true);
    expect(fires('<div className="border-l-2 border-l-danger/60" />')).toBe(true);
    expect(fires('<div className="has-[:checked]:bg-accent/10" />')).toBe(true);
    expect(fires('<div className="group-data-[state=active]:ring-accent/40" />')).toBe(true);
  });

  it('fires on the new surface tokens too, so the family cannot repeat the mistake', () => {
    expect(fires('<div className="bg-danger-surface/50" />')).toBe(true);
    expect(fires('<div className="bg-success-surface/40" />')).toBe(true);
  });

  it('does not fire on a literal palette colour, which genuinely takes the modifier', () => {
    expect(fires('<div className="bg-yellow-400/10 shadow-black/25 border-green-400/30" />')).toBe(false);
    expect(fires('<div className="bg-white/10 text-red-100" />')).toBe(false);
  });

  it('does not fire on the plain token classes that replaced the dead ones', () => {
    expect(
      fires('<div className="rounded border border-danger bg-danger-surface text-primary" />'),
    ).toBe(false);
    expect(fires('<div className="bg-accent-veil bg-accent-surface-strong" />')).toBe(false);
  });

  it('does not fire on an explicit color-mix, the escape hatch for a real alpha wash', () => {
    expect(
      fires('<div className="hover:bg-[color-mix(in_srgb,var(--danger)_14%,transparent)]" />'),
    ).toBe(false);
  });

  it('does not fire on a token name that merely starts with a banned one', () => {
    // `panel-raised` and `accent-muted` must win the alternation over `panel`
    // and `accent`; a bare `border-t-accent` has no modifier at all.
    expect(fires('<div className="bg-panel-raised border-t-accent" />')).toBe(false);
  });

  it('skips comment prose, so the defect stays documentable', () => {
    expect(fires(' * the pre-IMP30 `border-accent/40` emitted no CSS at all')).toBe(false);
    expect(fires('    // `border-danger/60 bg-danger/10` emitted NO CSS')).toBe(false);
    expect(fires('/* nobody reaches for bg-warn/10 */')).toBe(false);
  });

  it('inspects stylesheets as well, where an @apply could reintroduce it', () => {
    expect(RULE.extensions).toContain('.css');
    expect(
      collectViolations([RULE], [{ file: 'src/index.css', source: '  @apply bg-danger/10;' }]),
    ).toHaveLength(1);
  });

  it('drops a token from the ban the moment it is declared alpha-aware', () => {
    // The rule is derived from *how* the colour is declared, not from a list.
    const alphaAware = "colors: {\n  danger: 'rgb(var(--danger-rgb) / <alpha-value>)',\n  accent: 'var(--accent)',\n}";
    const tokens = bareVarColorTokens(alphaAware);
    expect(tokens).toEqual(['accent']);
    expect(tokenAlphaModifierPattern(tokens).test('bg-danger/10')).toBe(false);
    expect(tokenAlphaModifierPattern(tokens).test('bg-accent/10')).toBe(true);
  });
});

describe('the shipping tree', () => {
  // This case walks every shipping source. It measures 13.6 s locally under
  // `vitest run --coverage`; a two-core CI runner is four to six times slower,
  // which puts it past vitest's 30 s default, so the ceiling is sized for that.
  // The async collector yields between steps, so a slow pass cannot starve the
  // worker's RPC heartbeat the way one long synchronous call did.
  it('has no contract violations', async () => {
    expect(await collectUiContractViolationsAsync(buildRules(CONFIG_SOURCE), readShippingSources(), CONFIG_SOURCE, readRecord())).toEqual([]);
    readRecord().save();
  }, 180_000);
});

describe('internal terms in copy modules', () => {
  it('reports internal terminology in strings and template text with its source line', () => {
    const file = 'src/ui/example/Example.copy.ts';
    const source = [
      '// A worker can fail.',
      "const worker = 'worker-failed';",
      "export const failed = 'The image worker returned 409.';",
      'export const size = `The ${width} px GPU texture could not be made.`;',
      "export const mismatch = 'The input digest does not match.';",
      "export const invalid = 'The PNG checksum is invalid.';",
      "export const photo = 'Preserve the wood texture.';",
      "export const curve = 'Move the curve endpoint.';",
      'export const limit = `This GPU’s ${width} px texture limit was exceeded.`;',
    ].join('\n');
    expect(collectUiContractViolations([], [{ file, source }]).map(({ line }) => line)).toEqual([3, 4, 5, 6, 9]);
  });
});

describe('semantic action fills (rule 7)', () => {
  const ACTION_FILL_RULE = ruleMatching('raw accent/danger fills may not carry label text');

  it('rejects raw personalized/state fills paired with white labels in either order and variants', () => {
    expect(fires('<button className="bg-accent text-white" />', ACTION_FILL_RULE)).toBe(true);
    expect(fires('<button className="text-white hover:bg-danger" />', ACTION_FILL_RULE)).toBe(true);
    expect(fires('<button className="hover:bg-accent hover:text-white" />', ACTION_FILL_RULE)).toBe(true);
    expect(fires('<button className="bg-accent text-primary" />', ACTION_FILL_RULE)).toBe(true);
  });

  it('rejects concatenated and multiline class expressions as one control', () => {
    const source = [
      '<button',
      '  className={',
      "    'rounded text-white ' +",
      "    (active ? 'bg-accent' : 'bg-danger')",
      '  }',
      '/>',
    ].join('\n');
    expect(semanticActionFillViolations([{ file: 'fixture.tsx', source }])).toHaveLength(1);
  });

  it('rejects raw fills paired with inherited or descendant label colours', () => {
    const descendantLabel = '<button className="bg-accent"><span className="text-white">Save</span></button>';
    const inheritedLabel = '<button className="text-white"><span className="bg-danger">Delete</span></button>';
    const expressionLabel = '<button className="bg-accent"><span className="text-white">{label}</span></button>';
    expect(semanticActionFillViolations([{ file: 'fixture.tsx', source: descendantLabel }])).toHaveLength(1);
    expect(semanticActionFillViolations([{ file: 'fixture.tsx', source: inheritedLabel }])).toHaveLength(1);
    expect(semanticActionFillViolations([{ file: 'fixture.tsx', source: expressionLabel }])).toHaveLength(1);
  });

  it('resolves simple local class constants used by a JSX control', () => {
    const source = [
      'const buttonClasses = [',
      "  'bg-accent',",
      "  'text-white',",
      "].join(' ');",
      '<button className={buttonClasses}>Save</button>',
    ].join('\n');
    expect(semanticActionFillViolations([{ file: 'fixture.tsx', source }])).toHaveLength(1);
  });

  it('resolves shadowed class constants in the nearest lexical scope', () => {
    const source = [
      'function Bad() {',
      "  const classes = ['bg-accent', 'text-white'].join(' ');",
      '  return <button className={classes}>Save</button>;',
      '}',
      'function Good() {',
      "  const classes = 'bg-action text-white';",
      '  return <button className={classes}>Save</button>;',
      '}',
    ].join('\n');
    expect(semanticActionFillViolations([{ file: 'fixture.tsx', source }])).toHaveLength(1);
  });

  it('allows stable semantic action fills and state surfaces', () => {
    expect(fires('<button className="bg-action text-white" />', ACTION_FILL_RULE)).toBe(false);
    expect(fires('<button className="bg-danger-action text-white" />', ACTION_FILL_RULE)).toBe(false);
    expect(fires('<span className="bg-accent-surface text-primary" />', ACTION_FILL_RULE)).toBe(false);
  });
});

describe('document precondition word order (rule 8)', () => {
  const WORD_ORDER_RULE = ruleMatching('document preconditions must say');

  it('rejects the reversed word order in TypeScript product copy', () => {
    expect(WORD_ORDER_RULE.extensions).toEqual(['.ts', '.tsx']);
    expect(fires("const tooltip = 'Create or open a document to add a layer';", WORD_ORDER_RULE)).toBe(true);
    expect(
      collectViolations(
        [WORD_ORDER_RULE],
        [{ file: 'fixture.ts', source: "const body = 'Create or open a document to build a layer stack.';" }],
      ),
    ).toHaveLength(1);
  });

  it('allows both re-scoped forms when they use the binding word order', () => {
    expect(fires("const tooltip = 'Open or create a document to add a layer';", WORD_ORDER_RULE)).toBe(false);
    expect(fires("const error = 'Open or create a document before adding a layer.';", WORD_ORDER_RULE)).toBe(false);
  });
});

describe('alpha-modifier ban covers colours the config cannot name', () => {
  it('bans `current`, which has the same defect for a different reason', () => {
    // `currentColor` is not a config token, so the config-derived sweep cannot
    // see it — but Tailwind 3 cannot split it into channels either, so
    // `border-current/30` emits no CSS and the element falls back to
    // Preflight's grey. Found in the wild twice AFTER the config ban shipped.
    const pattern = tokenAlphaModifierPattern([
      ...bareVarColorTokens(readFileSync('tailwind.config.js', 'utf8')),
      ...NON_CONFIG_ALPHA_UNSAFE_COLORS,
    ]);
    expect(pattern.test('border border-current/30 bg-black/10')).toBe(true);
    expect(pattern.test('border border-current bg-black/10')).toBe(false);
  });

  it('does not fire on prose inside a JSX block comment', () => {
    // The place a banned pattern most often appears in prose is a comment
    // explaining why it is banned. A guard that fires on its own documentation
    // teaches people to delete the explanation.
    const source = [
      'const a = 1;',
      '{/*',
      '  `border-current/30` emitted no CSS at all — this line must not trip',
      '  the rule, because its continuation lines start with prose.',
      '*/}',
      'const b = 2;',
    ].join('\n');
    const blanked = blankBlockComments(source).split('\n');
    expect(blanked).toHaveLength(6);
    expect(blanked[2]).not.toContain('border-current/30');
    expect(blanked[0]).toBe('const a = 1;');
    expect(blanked[5]).toBe('const b = 2;');
  });
});

/**
 * Rule 6 is rule 5's quieter sibling.
 *
 * Rule 5 catches classes that emit NO CSS. This one catches classes that emit CSS perfectly and are
 * simply wrong on one of the two themes: `text-amber-400` reads fine on the dark panel and measures
 * ~1.5:1 on the light one. Nothing errors, nothing looks broken in review, and a light-theme user
 * cannot read the control — which is how the star ratings and the "Planning Canceled" card shipped
 * unreadable, and how `docs/manual/accessibility.md` ended up documenting a WCAG failure rather than
 * the tree fixing it.
 *
 * The exemption is the subtle part: a fixed foreground over a fixed scrim is theme-independent by
 * construction, so those must NOT fire.
 */
const FIXED_PALETTE_RULE: Rule = {
  rule: 'fixture',
  pattern: fixedPaletteColorPattern(),
  extensions: ['.tsx'],
  skipComments: true,
};

describe('fixedPaletteColorPattern (rule 6)', () => {
  it('fires on a fixed palette colour in a theme-aware surface', () => {
    expect(fires(`<Star className={'h-4 w-4 ' + 'fill-amber-400 text-amber-400'} />`, FIXED_PALETTE_RULE)).toBe(true);
    expect(fires('<div className="border-yellow-400/40 bg-yellow-400/10" />', FIXED_PALETTE_RULE)).toBe(true);
    expect(fires('<button className="hover:text-amber-400" />', FIXED_PALETTE_RULE)).toBe(true);
  });

  it('does not fire on a fixed foreground over a fixed scrim', () => {
    // The real exemption, from the rating badges drawn over thumbnails. The panel is not the
    // background here — the scrim is — so neither colour depends on the theme.
    expect(fires('<span className="absolute rounded bg-black/55 px-1.5 text-amber-300" />', FIXED_PALETTE_RULE)).toBe(false);
    expect(fires('<span className="bg-white/70 text-slate-900" />', FIXED_PALETTE_RULE)).toBe(false);
  });

  it('does not fire on semantic tokens, which are what the rule is steering toward', () => {
    expect(fires('<Star className="fill-warn text-warn" />', FIXED_PALETTE_RULE)).toBe(false);
    expect(fires('<div className="border-warn-border bg-warn-surface text-primary" />', FIXED_PALETTE_RULE)).toBe(false);
  });

  it('does not fire on non-colour utilities that merely end in a number', () => {
    expect(fires('<div className="gap-4 w-96 text-[9px] grid-cols-2" />', FIXED_PALETTE_RULE)).toBe(false);
  });

  it('does not fire on prose explaining the rule', () => {
    // Same lesson rule 5 learned: the place a banned pattern most often appears is a comment
    // saying why it is banned.
    expect(fires('  // never use text-amber-400 here; use text-warn', FIXED_PALETTE_RULE)).toBe(false);
  });

  it('leaves the shipped tree clean', () => {
    const violations = collectViolations(buildRules(CONFIG_SOURCE), readShippingSources(), { skip: readRecord().has, clean: () => undefined });
    expect(violations).toEqual([]);
  });
});

/**
 * Rule 9 is rule 5's cousin: a class that emits no CSS, arrived at by
 * misspelling rather than by an impossible opacity modifier.
 *
 * `tailwind.config.js` used to map `--border-control` under the key
 * `control-border`, so the only utility Tailwind emitted was
 * `.border-control-border` — while 48 of the 68 sites in `src/` wrote
 * `border-control`, the spelling the CSS custom property suggests. Those 48
 * fields and buttons drew Preflight's `#e5e7eb` hairline on dark chrome
 * instead of `#80818c`. Renaming the key to `control` made the majority
 * spelling the real one and healed all 48 with no source edit; this rule is
 * what stops either dead spelling from being written again.
 */
describe('dead field-border spellings (rule 9)', () => {
  const CONTROL_BORDER_RULE = ruleMatching('the field-border token is spelled');

  it('is the rule the config rename left behind', () => {
    expect(CONTROL_BORDER_RULE.rule).toBe(DEAD_CONTROL_BORDER_RULE);
  });

  it('fires on both spellings the tree had actually accumulated', () => {
    expect(fires('<input className="rounded border border-control-border bg-input" />', CONTROL_BORDER_RULE)).toBe(true);
    expect(fires('<button className="rounded border border-border-control px-3" />', CONTROL_BORDER_RULE)).toBe(true);
    expect(fires("const control = 'min-h-11 rounded border border-border-control px-3';", CONTROL_BORDER_RULE)).toBe(true);
  });

  it('fires through a variant prefix and a border side', () => {
    expect(fires('<div className="hover:border-control-border" />', CONTROL_BORDER_RULE)).toBe(true);
    expect(fires('<div className="data-[state=open]:border-border-control" />', CONTROL_BORDER_RULE)).toBe(true);
  });

  it('is silent on the healed spelling and on the neighbouring border tokens', () => {
    expect(fires('<input className="rounded border border-control bg-input" />', CONTROL_BORDER_RULE)).toBe(false);
    expect(fires('<div className="border border-border bg-panel" />', CONTROL_BORDER_RULE)).toBe(false);
    expect(fires('<div className="border-t border-strong" />', CONTROL_BORDER_RULE)).toBe(false);
    expect(fires('<div className="border-l-2 border-l-control" />', CONTROL_BORDER_RULE)).toBe(false);
  });

  it('inspects stylesheets as well, where an @apply could reintroduce it', () => {
    expect(CONTROL_BORDER_RULE.extensions).toContain('.css');
    expect(
      collectViolations([CONTROL_BORDER_RULE], [{ file: 'src/index.css', source: '  @apply border-control-border;' }]),
    ).toHaveLength(1);
  });

  it('skips comment prose, so the defect stays documentable', () => {
    expect(fires(' * `border-control-border` emitted no CSS at all', CONTROL_BORDER_RULE)).toBe(false);
    expect(fires('  // never write border-border-control; the token is border-control', CONTROL_BORDER_RULE)).toBe(false);
  });

  it('keeps the config key and the utility the 48 sites already write in agreement', () => {
    // The whole defect was the config key and the CSS custom property
    // disagreeing. `control` + `--border-control` is what makes
    // `border-control` — the spelling the tree overwhelmingly uses — real.
    expect(CONFIG_SOURCE).toContain("control: 'var(--border-control)'");
    expect(CONFIG_SOURCE).not.toContain("'control-border'");
    expect(TOKENS).toContain('control');
  });
});

/**
 * Rule 10 is the general case rule 5 could not reach.
 *
 * Rule 5 catches a class that emits no CSS because Tailwind cannot decompose an
 * opaque `var()` into channels. Rule 10 catches the other half of the same
 * family: the class emits no CSS because the NAME is not a colour the theme
 * declares. It had shipped in four shapes — the CSS custom property written
 * after the family (`bg-bg-panel`, `text-text-primary`, `ring-offset-bg-app`),
 * the config key the wrong way round (`border-control-border`), and names
 * nobody ever declared (`bg-surface`, `ring-focus`).
 *
 * Its scope is the interesting part. Outside a `className`, `shadow-zone` is a
 * phrase in a sentence, `ring-assist` is a tool id and `outline-style` is a
 * word in a description — a name-based rule over whole lines reports all three.
 * So the rule reads `className` attributes (with same-file class constants
 * expanded into them) and nothing else.
 */
describe('dead colour utilities (rule 10)', () => {
  const RESOLVABLE = new Set<string>([...bareVarColorTokens(CONFIG_SOURCE), ...BASE_COLOR_KEYWORDS]);
  const dead = (classText: string): string[] => deadColorUtilityNames(classText, RESOLVABLE);
  const inClassName = (source: string): ReturnType<typeof deadColorUtilityViolations> =>
    deadColorUtilityViolations([{ file: 'fixture.tsx', source }], CONFIG_SOURCE);

  it('names every dead class the sweep removed', () => {
    expect(dead('h-1.5 w-12 overflow-hidden rounded bg-bg-input')).toEqual(['bg-bg-input']);
    expect(dead('rounded border border-border bg-bg-panel')).toEqual(['bg-bg-panel']);
    expect(dead('text-xs font-medium text-text-primary')).toEqual(['text-text-primary']);
    expect(dead('text-xs text-text-secondary')).toEqual(['text-text-secondary']);
    expect(dead('mt-2 rounded border border-border bg-surface p-2')).toEqual(['bg-surface']);
    expect(dead('rounded focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-bg-app'))
      .toEqual(['ring-offset-bg-app']);
    expect(dead('focus-within:ring-focus flex h-8')).toEqual(['ring-focus']);
  });

  it('sees through an opacity modifier, which rule 5 cannot judge on a name it does not know', () => {
    // `bg-surface/95` is dead twice over: no such colour, and no modifier could
    // apply to it anyway. Rule 5's token list cannot see it, because `surface`
    // is not in the config at all.
    expect(dead('absolute rounded border border-border bg-surface/95 p-2')).toEqual(['bg-surface']);
  });

  it('is silent on the classes that replaced them', () => {
    expect(dead('rounded bg-input')).toEqual([]);
    expect(dead('rounded border border-border bg-panel')).toEqual([]);
    expect(dead('text-xs font-medium text-primary')).toEqual([]);
    expect(dead('rounded border border-border bg-panel-raised p-2')).toEqual([]);
    expect(dead('focus:ring-offset-2 focus:ring-offset-app')).toEqual([]);
  });

  it('leaves rule 9 to explain the two spellings it already names', () => {
    // Both would otherwise be reported twice on the same line: once as "not a
    // colour", once with the actual repair. The repair is the useful one.
    expect(dead('rounded border border-control-border bg-input')).toEqual([]);
    expect(dead('rounded border border-border-control px-3')).toEqual([]);
  });

  it('is silent on every Tailwind non-colour utility the tree already uses', () => {
    const live = [
      'bg-gradient-to-l bg-none bg-cover bg-center bg-no-repeat bg-clip-text bg-blend-multiply',
      'text-xs text-sm text-base text-xl text-left text-center text-right text-ellipsis text-nowrap',
      'border-t border-b-0 border-l-2 border-l-4 border-x-2 border-y border-dashed border-collapse',
      'divide-y divide-x-reverse divide-dotted',
      'ring-inset ring-offset-2 outline-none outline-offset-2',
      'shadow-sm shadow-md shadow-lg shadow-xl decoration-solid fill-none stroke-none accent-auto',
    ].join(' ');
    expect(dead(live)).toEqual([]);
  });

  it('is silent on arbitrary values, which are CSS rather than theme names', () => {
    expect(dead('bg-[var(--bg-input)] text-[12px] border-[var(--border)] shadow-[0_1px_2px]')).toEqual([]);
    // The comma is why this rule does not split on one: `border-color` inside a
    // transition list would otherwise read as a class of its own.
    expect(dead('transition-[background-color,border-color,box-shadow] duration-150')).toEqual([]);
    expect(dead('[&>svg]:text-muted has-[:checked]:bg-accent-surface')).toEqual([]);
  });

  it('is silent on base colours and on a palette hue with its shade', () => {
    expect(dead('bg-transparent border-current fill-current text-white bg-black/55')).toEqual([]);
    // Rule 6 decides whether a fixed hue belongs in a theme-aware surface; it
    // is emitted CSS either way, so it is not this rule's business.
    expect(dead('text-amber-300 bg-yellow-400/10 border-green-400')).toEqual([]);
  });

  it('fires through a variant chain, including an arbitrary variant', () => {
    expect(dead('hover:bg-surface')).toEqual(['bg-surface']);
    expect(dead('data-[state=open]:text-text-primary')).toEqual(['text-text-primary']);
    expect(dead('group-hover:focus-visible:bg-bg-panel')).toEqual(['bg-bg-panel']);
    expect(dead('[&>svg]:text-text-muted')).toEqual(['text-text-muted']);
  });

  it('reads a className through a local class constant, as the real defect was written', () => {
    // FollowThisEditReview and DemonstrationHistoryPanel both keep their shared
    // control classes in a file-level `const`; an attribute-text-only rule sees
    // `{control}` and nothing else.
    const source = [
      "const control = 'min-h-11 rounded border border-border bg-surface px-3 py-2';",
      '<button className={control}>Keep</button>',
    ].join('\n');
    const violations = inClassName(source);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(2);
    expect(violations[0]?.rule).toBe(DEAD_COLOR_UTILITY_RULE);
    expect(violations[0]?.excerpt).toContain('bg-surface');
  });

  it('reads only className attributes, so project vocabulary is not a violation', () => {
    // Every one of these is real: a tool id, a display name, a sentence in a
    // command description, an SVG attribute name, a command id. A rule that
    // scanned whole lines would report all five.
    const source = [
      "const tools = { 'ring-assist': 'Circle Region lasso' };",
      "const zone = { 'zone-mean-shadows': 'shadow-zone brightness' };",
      "const op = { description: 'Turn contours into an outline-style layer.' };",
      "const svg = { 'text-anchor': 'middle', 'fill-opacity': '0.5', 'stroke-width': 2 };",
      "const command = 'fill-layer-to-selection';",
      '<div className="bg-panel text-primary" />',
    ].join('\n');
    expect(inClassName(source)).toEqual([]);
  });

  it('reports the offending class, not just the line it sits on', () => {
    const violations = inClassName('<p className="text-xs text-text-secondary">body</p>');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.excerpt.startsWith('text-text-secondary')).toBe(true);
  });

  it('keeps a keyword table for every family that has non-colour utilities', () => {
    // An over-tight table does not fail safely: it fails `npm run verify` on
    // the next lane that writes a legitimate Tailwind class nobody had used
    // yet. Losing a family's table entirely is the loudest version of that.
    expect(Object.keys(COLOR_FAMILY_KEYWORDS).sort()).toEqual([
      'accent', 'bg', 'border', 'caret', 'decoration', 'divide', 'fill', 'from',
      'outline', 'placeholder', 'ring', 'ring-offset', 'shadow', 'stroke', 'text',
      'to', 'via',
    ]);
  });
});

/**
 * Rule 11 is the naming counterpart of rule 5, and it fails the same way: the
 * attribute reads perfectly in review and reaches no user, because ARIA 1.2
 * maps a roleless div/span/p/pre to role=generic where naming is PROHIBITED.
 * jsdom does not implement the prohibition and Playwright's `getByLabel`
 * matches the attribute, so every existing assertion passed on markup Chromium
 * drops — which is why the guard has to be structural rather than a label query.
 */
describe('prohibited naming hosts (rule 11)', () => {
  const hosts = (source: string) =>
    prohibitedNamingHostViolations([{ file: 'fixture.tsx', source }]);

  it('flags a bare div that carries an accessible name', () => {
    const violations = hosts('<div aria-label="History statistics">stats</div>');
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(1);
    expect(violations[0]?.rule).toBe(PROHIBITED_NAMING_HOST_RULE);
    expect(violations[0]?.excerpt.startsWith('<div>')).toBe(true);
  });

  it('flags aria-labelledby too, which role=generic prohibits identically', () => {
    expect(hosts('<span aria-labelledby="heading-id">12</span>')).toHaveLength(1);
  });

  it('allows the repair: a role that permits naming', () => {
    expect(hosts('<div aria-label="History statistics" role="group">stats</div>')).toEqual([]);
    expect(hosts('<span aria-label="Loading automation jobs" role="img" />')).toEqual([]);
  });

  it('allows the other repair: aria-hidden abbreviation beside an sr-only sentence', () => {
    const source = [
      '<span className="numeric">',
      '  <span aria-hidden="true">{records.length}</span>',
      '  <span className="sr-only">{summary}</span>',
      '</span>',
    ].join('\n');
    expect(hosts(source)).toEqual([]);
  });

  it('leaves every element whose native role permits naming alone', () => {
    // These are correct markup, not violations, and a rule that reported them
    // would be deleted rather than obeyed.
    const source = [
      '<section aria-label="Pinned picker readouts" />',
      '<nav aria-label="Ask body navigation" />',
      '<ul aria-label="Open documents" />',
      '<li aria-label="Background layer" />',
      '<dl aria-label="Document identity" />',
      '<canvas aria-label="Navigator minimap" />',
      '<img alt="" aria-label="Proposal overlay" />',
      '<button aria-label="Pin Levels to favorites" />',
      '<input aria-label="Search recent files" />',
      '<figure aria-label="Before preview" />',
      '<table aria-label="Channel statistics" />',
    ].join('\n');
    expect(hosts(source)).toEqual([]);
  });

  it('skips an element carrying a spread, because the spread may supply the role', () => {
    // Deliberate: this rule does not do dataflow, and the standing bar for this
    // script is zero known false positives.
    expect(hosts('<div {...props} aria-label="Tool identity" />')).toEqual([]);
    expect(hosts('<div aria-label="Tool identity" {...rest}>x</div>')).toEqual([]);
  });

  it('skips a component tag, whose props are not DOM attributes', () => {
    expect(hosts('<Tooltip aria-label="Contrast" />')).toEqual([]);
    expect(hosts('<Panel.Body aria-label="Contrast" />')).toEqual([]);
  });

  it('cannot fire on its own documentation, in either comment syntax', () => {
    // The load-bearing case. An AST rule classifies commented markup as trivia,
    // so no JSX node exists for it; `blankBlockComments` additionally keeps the
    // reported line numbers aligned with the two sibling className rules.
    const source = [
      '/**',
      ' * Never write `<div aria-label="Contrast">` — role=generic prohibits it.',
      ' * <span aria-label="also not this" />',
      ' */',
      'function Example() {',
      '  return <div role="group" aria-label="Contrast">',
      '    {/* <p aria-label="nor this one">body</p> */}',
      '    <span aria-hidden="true">4.6:1</span>',
      '  </div>;',
      '}',
    ].join('\n');
    expect(hosts(source)).toEqual([]);
  });

  it('reports the line the name sits on, not the line the tag opens on', () => {
    const source = [
      '<div',
      '  className="grid gap-2"',
      '  aria-label={overview.ariaLabel}',
      '>',
      '  {overview.countLabel}',
      '</div>',
    ].join('\n');
    const violations = hosts(source);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(3);
  });

  it('reads .tsx only, so a name in a .ts copy module is not a host', () => {
    const source = "export const META = { ariaLabel: 'Foreground #000000 on background #ffffff' };";
    expect(prohibitedNamingHostViolations([{ file: 'fixture.ts', source }])).toEqual([]);
  });

  it('keeps figcaption in the set and figure out of it', () => {
    // `figure` has a native role that permits naming; the caption inside it is
    // role=generic like every other phrasing wrapper.
    expect(NAME_PROHIBITED_INTRINSICS.has('figcaption')).toBe(true);
    expect(NAME_PROHIBITED_INTRINSICS.has('figure')).toBe(false);
    expect(hosts('<figcaption aria-label="Before preview">Before</figcaption>')).toHaveLength(1);
  });
});

describe('tooltips over disabled children (rule 12)', () => {
  const refusals = (source: string, file = 'src/ui/fixture.tsx') =>
    tooltipOverDisabledViolations([{ file, source }]);

  it('flags a hand-rolled disabled button under a Tooltip', () => {
    const violations = refusals(
      '<Tooltip content={full ? "The export queue is full" : "Queue another size"}>\n'
      + '  <button disabled={full}>Add size</button>\n'
      + '</Tooltip>',
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(2);
    expect(violations[0]?.rule).toBe(TOOLTIP_OVER_DISABLED_RULE);
    expect(violations[0]?.excerpt.startsWith('<button disabled>')).toBe(true);
  });

  it('flags a disabled IconButton, which spreads disabled onto a native button', () => {
    const violations = refusals(
      '<Tooltip content={locked ? "16-bit TIFF locks the size queue" : "Remove this size"}>\n'
      + '  <IconButton disabled={locked} label="Remove export size 1" />\n'
      + '</Tooltip>',
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.excerpt.startsWith('<IconButton disabled>')).toBe(true);
  });

  it('allows disabled={false}, which is a literal non-refusal', () => {
    expect(refusals('<Tooltip content={tip}>\n  <button disabled={false}>Go</button>\n</Tooltip>')).toEqual([]);
  });

  it('allows a child with no disabled attribute at all', () => {
    expect(refusals('<Tooltip content={tip}>\n  <button>Go</button>\n</Tooltip>')).toEqual([]);
  });

  it('allows the repair: the reason rides the accessible name', () => {
    // The name branches on the same signal the tooltip branches on, so the
    // sentence the tooltip cannot deliver is already in the name.
    expect(refusals(
      '<Tooltip content={reason ?? "Queue another export size"}>\n'
      + '  <button aria-label={reason ? "Add size. " + reason : undefined} disabled={full}>Add size</button>\n'
      + '</Tooltip>',
    )).toEqual([]);
  });

  it('still flags a name that ignores a signal the tooltip branches on', () => {
    // Same markup as the repair above with `reason` dropped from the name: the
    // refusal is computed, rendered into an unopenable tooltip, and lost.
    expect(refusals(
      '<Tooltip content={reason ?? "Queue another export size"}>\n'
      + '  <button aria-label="Add size" disabled={full}>Add size</button>\n'
      + '</Tooltip>',
    )).toHaveLength(1);
  });

  it('never exempts a constant tooltip sentence, whatever the name says', () => {
    // A string literal reads no signals, and the empty set is a subset of
    // everything — so the exemption must exclude it explicitly or a fixed
    // sentence over a disabled child would pass on any name at all.
    expect(refusals(
      '<Tooltip content="Save the current document as a new version">\n'
      + '  <button aria-label={"Save a new version of " + ref.title} disabled={working} />\n'
      + '</Tooltip>',
    )).toHaveLength(1);
  });

  it('reads a property access as its root object, and exempts one meta on both sides', () => {
    // This is the rule's documented false-NEGATIVE edge, pinned deliberately.
    // Comparing `meta.tooltip` against `meta.label` as distinct signals would
    // flag CanvasView's zoom controls, whose `viewportZoomActionLabel` already
    // returns "Open a document to …" for the refused state — a false positive,
    // which this script's header forbids outright. Collapsing to the root
    // accepts the pair instead: one helper computed both strings from the same
    // state, and whether the name repeats the tooltip's sentence is a review
    // question, not a decidable one.
    expect(refusals(
      '<Tooltip content={meta.tooltip}>\n  <button aria-label={meta.label} disabled={!document} />\n</Tooltip>',
    )).toEqual([]);
    // A name built from a DIFFERENT object still fires: no shared signal at all.
    expect(refusals(
      '<Tooltip content={meta.tooltip}>\n  <button aria-label={other.label} disabled={!document} />\n</Tooltip>',
    )).toHaveLength(1);
  });

  it('reads a method call on a signal as that signal', () => {
    // `label.toLowerCase()` is the same signal as `label`; treating the call
    // as a distinct one would flag every tooltip that lowercases a word.
    expect(refusals(
      '<Tooltip content={why ?? ("Turn " + label.toLowerCase() + " off")}>\n'
      + '  <button aria-label={label + (why ? ". " + why : "")} disabled={off} />\n'
      + '</Tooltip>',
    )).toEqual([]);
  });

  it('skips TooltipIconButton, whose disabled branch is the repair itself', () => {
    const source = '<Tooltip content={tooltip} side={side}>\n  <IconButton disabled={disabled} label={label} />\n</Tooltip>';
    expect(refusals(source, 'src/ui/primitives/TooltipIconButton.tsx')).toEqual([]);
    expect(refusals(source, 'src/ui/primitives/Other.tsx')).toHaveLength(1);
  });

  it('reads .tsx only, so a copy module naming a disabled state is not a site', () => {
    const source = "export const META = { disabled: true, tooltip: 'The export queue is full' };";
    expect(tooltipOverDisabledViolations([{ file: 'src/ui/fixture.ts', source }])).toEqual([]);
  });

  it('cannot fire on commented-out markup, because trivia makes no JSX node', () => {
    const source = '/* <Tooltip content={tip}><button disabled={x} /></Tooltip> */\nconst ok = 1;';
    expect(refusals(source)).toEqual([]);
  });
});

describe('prose on an elevated surface (rule 13)', () => {
  // Exercise the scanner with an unsafe admission, independently of the currently safe palette.
  beforeEach(() => { vi.spyOn(proseAdmission, 'inadmissibleProseTokens').mockReturnValue(['text-muted']); });
  afterEach(() => { vi.restoreAllMocks(); });
  const prose = (source: string, file = 'src/ui/fixture.tsx') =>
    elevatedProseViolations([{ file, source }]);

  it('flags text-muted under a raised host', () => {
    const violations = prose(
      '<div className="bg-panel-raised px-3">\n  <span className="text-[10px] text-muted">{summary}</span>\n</div>',
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.line).toBe(2);
    expect(violations[0]?.rule).toBe(ELEVATED_PROSE_RULE);
    expect(violations[0]?.excerpt.startsWith('text-muted on bg-panel-raised')).toBe(true);
  });

  it('allows the repair, which the same table marks admissible at 5.13', () => {
    expect(prose(
      '<div className="bg-panel-raised px-3">\n  <span className="text-[10px] text-secondary">{summary}</span>\n</div>',
    )).toEqual([]);
  });

  it('ignores a variant-prefixed occurrence, which is a transient state', () => {
    expect(prose(
      '<div className="bg-panel-raised">\n  <span className="text-secondary hover:text-muted">x</span>\n</div>',
    )).toEqual([]);
  });

  it('resets at a descendant that paints its own background', () => {
    expect(prose(
      '<div className="bg-panel-raised">\n'
      + '  <div className="rounded bg-input p-2">\n'
      + '    <span className="text-muted">x</span>\n'
      + '  </div>\n'
      + '</div>',
    )).toEqual([]);
  });

  it('skips aria-hidden elements, which clear the 3:1 non-text floor at 4.27', () => {
    expect(prose(
      '<div className="bg-panel-raised">\n  <Chevron aria-hidden="true" className="h-3.5 text-muted" />\n</div>',
    )).toEqual([]);
  });

  it('catches a host that only SOMETIMES emits the surface', () => {
    // ChannelsPanel's exact shape. A rule reading literals alone would miss the
    // keyboard-chord site the contrast table's own comment was written after.
    expect(prose(
      '<li className={row.targeted ? "border-accent bg-panel-raised text-primary" : "border-transparent text-secondary hover:bg-hover"}>\n'
      + '  <span className="numeric text-[11px] text-muted">{row.shortcut}</span>\n'
      + '</li>',
    )).toHaveLength(1);
  });

  it('resolves a same-file class constant', () => {
    expect(prose(
      'const CARD = "rounded border border-border bg-panel-raised p-2";\n'
      + 'const view = <div className={CARD}>\n  <p className="text-muted">why</p>\n</div>;',
    )).toHaveLength(1);
  });

  it('reads an element class, never its subtree', () => {
    // The expander returns the whole text of whatever node it is given, so
    // handing it the element rather than the className initializer made every
    // ancestor appear to emit every class any descendant carried.
    expect(prose(
      '<section className="bg-panel">\n'
      + '  <p className="text-muted">flat surface, admissible</p>\n'
      + '  <footer className="bg-panel-raised">raised</footer>\n'
      + '</section>',
    )).toEqual([]);
  });

  it('reads .tsx only, so a copy module naming a token is not a site', () => {
    const source = "export const CARD = 'bg-panel-raised text-muted';";
    expect(elevatedProseViolations([{ file: 'src/ui/fixture.ts', source }])).toEqual([]);
  });

  it('cannot fire on commented-out markup', () => {
    const source = '/* <div className="bg-panel-raised"><p className="text-muted">x</p></div> */\nconst ok = 1;';
    expect(prose(source)).toEqual([]);
  });

  it('admits every Graphite text pair on raised and active surfaces', () => {
    vi.restoreAllMocks();
    expect(inadmissibleProseTokens('bg-panel-raised')).toEqual([]);
    expect(CARRIES_PROSE.dark['bg-panel-raised']['text-muted']).toBe(true);
    expect(inadmissibleProseTokens('bg-active')).toEqual([]);
    expect(prose('<div className="bg-panel-raised text-muted">readable</div>')).toEqual([]);
  });

  // The hub must remain safe even if future token changes revoke muted-text admission.
  it('holds the whole hub at zero, where no backlog entry can grandfather it back', () => {
    const hub = readShippingSources()
      .filter(({ file }) => file.startsWith('src/ui/hub/'))
      .map(({ file, source }) => ({ file: `not-in-the-backlog/${file}`, source }));

    expect(hub.length).toBeGreaterThan(0);
    expect(
      elevatedProseViolations(hub).map(
        (violation) => `${violation.file.replace('not-in-the-backlog/', '')}:${violation.line}`,
      ),
    ).toEqual([]);
  });

  it('rejects unsafe pairs even in files previously exempted by the backlog', () => {
    expect(prose('<div className="bg-panel-raised text-muted">unsafe</div>',
      'src/ui/layout/CommandPalette.tsx')).toHaveLength(1);
  });
});

/**
 * Rules 14-16 — the three copy splits SHAPE1 closed.
 *
 * Each rule is one line of regex and a page of exclusions, and the exclusions are
 * the part worth testing: the tree is full of ASCII `x` that is NOT a dimension
 * (axis keys, hex literals, command ids, asset filenames), `->` that is not an
 * arrow (the XML comment terminator), and plural nouns that carry no count at all
 * (Tailwind's `items-center`). A rule that fires on those would be deleted within
 * a round, so these pin the silence as hard as the noise.
 */
const DIMENSION_RULE = ruleMatching('a dimension is `W × H`');
const ARROW_RULE = ruleMatching('use `→`, not `->`');
const PLURAL_RULE = ruleMatching('bare plural noun');

describe('the dimension separator (rule 14)', () => {
  it('ignores non-copy directories without a backlog while still checking copy helpers', () => {
    const source = 'return `${width}x${height}`;\nreturn `${a}x${b}`;';
    for (const file of ['src/engine/gl/fboPool.ts', 'src/engine/ops/newProgram.ts', 'src/types/dimensions.ts', 'src/test/newFixture.ts']) {
      expect(collectViolations([DIMENSION_RULE], [{ file, source }])).toEqual([]);
      expect(DIMENSION_RULE.backlog?.[file]).toBeUndefined();
    }
    for (const file of ['src/ui/Size.tsx', 'src/lib/shell/sizeCopy.ts', 'src/lib/color/sizeCopy.ts']) {
      expect(collectViolations([DIMENSION_RULE], [{ file, source }])).toHaveLength(2);
    }
    expect(collectViolations([ARROW_RULE], [{ file: 'src/engine/gl/program.ts', source: "const name = 'before -> after';" }])).toHaveLength(1);
  });

  it('fires on all four spellings of an ASCII dimension', () => {
    expect(fires("const s = w.toString() + ' x ' + h.toString() + ' px';", DIMENSION_RULE)).toBe(true);
    expect(fires("const s = size.toString() + 'x' + size.toString();", DIMENSION_RULE)).toBe(true);
    expect(fires('const s = `${width}x${height}`;', DIMENSION_RULE)).toBe(true);
    expect(fires("const s = '1600 x 1000 transparent';", DIMENSION_RULE)).toBe(true);
    expect(fires("const s = '3x3';", DIMENSION_RULE)).toBe(true);
  });

  it('fires in JSX text, the shape the SHAPE1 landing gate found after the string sweep', () => {
    expect(fires('<span>{target.width} x {target.height}</span>', DIMENSION_RULE)).toBe(true);
  });

  it('distinguishes SVG coordinate attributes from JSX dimensions', () => {
    expect(fires('<line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />', DIMENSION_RULE)).toBe(false);
    expect(fires('<g data-value={value} x20 = {position} />', DIMENSION_RULE)).toBe(false);
    expect(fires('<span>{width} x 20 px</span>', DIMENSION_RULE)).toBe(true);
    expect(fires('<span>{width}x2</span>', DIMENSION_RULE)).toBe(true);
  });

  it('is silent on the bare axis key, which is what `x` almost always means here', () => {
    expect(fires("const keys = ['x', 'y', 'width', 'height'];", DIMENSION_RULE)).toBe(false);
    expect(fires("function axis(a: 'x' | 'y'): void {}", DIMENSION_RULE)).toBe(false);
    expect(fires("const position = 'x ' + x.toString() + ', y ' + y.toString();", DIMENSION_RULE)).toBe(false);
  });

  it('spares the one correct ASCII x in the tree: a filename suffix', () => {
    // src/lib/export/workspace.ts — `-2x`. No trailing `+`, so the two-sided
    // concatenation shape does not reach it and no file exemption is needed.
    expect(fires("return '-' + scaleText + 'x';", DIMENSION_RULE)).toBe(false);
  });

  it('spares hex literals, command ids and asset filenames', () => {
    expect(fires('const mask = 0x8000;', DIMENSION_RULE)).toBe(false);
    expect(fires('throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);', DIMENSION_RULE)).toBe(false);
    expect(fires("{ id: 'editor.tool-options.picker.sample-3x3' },", DIMENSION_RULE)).toBe(false);
    expect(fires("import url from '@/assets/models/selfie_multiclass_256x256.tflite?url';", DIMENSION_RULE)).toBe(false);
    expect(fires('export function laplacian3x3(plane: FloatPlane): FloatPlane {', DIMENSION_RULE)).toBe(false);
  });

  it('does not fire on the comment that explains it', () => {
    expect(fires('  // the curve LUT is a separate 256x2 lookup texture', DIMENSION_RULE)).toBe(false);
    expect(fires("'edge-detect': spatial(() => 2), // 3x3 Sobel", DIMENSION_RULE)).toBe(false);
  });
});

describe('the ASCII arrow (rule 15)', () => {
  it('fires inside a string and in JSX text, which a string-only rule would miss', () => {
    expect(fires("return before + ' -> ' + after;", ARROW_RULE)).toBe(true);
    expect(fires('<p>{`${a} -> ${b}`}</p>', ARROW_RULE)).toBe(true);
    expect(fires('<p>before -> after</p>', ARROW_RULE)).toBe(true);
  });

  it('is silent on the XML comment terminator and on a fat arrow', () => {
    // src/lib/project/openRaster.ts scans for `-->`; that is a parser token.
    expect(fires("const close = xml.indexOf('-->', open + 4);", ARROW_RULE)).toBe(false);
    expect(fires('const f = (a: number) => a + 1;', ARROW_RULE)).toBe(false);
  });

  it('does not fire on the comment that explains it', () => {
    expect(fires('  boxBlurH(a, b, w, h, r); // a -> b', ARROW_RULE)).toBe(false);
  });
});

describe('the bare plural after a count (rule 16)', () => {
  it('fires on both computed forms', () => {
    expect(fires('return `${stats.groupCount} groups`;', PLURAL_RULE)).toBe(true);
    expect(fires("return count.toString() + ' layers';", PLURAL_RULE)).toBe(true);
  });

  it('is silent once the site goes through countNoun', () => {
    expect(fires("return countNoun(stats.groupCount, 'group');", PLURAL_RULE)).toBe(false);
    expect(fires("return countNoun(total, 'match', 'matches');", PLURAL_RULE)).toBe(false);
  });

  it('fires on a JSX expression followed by the noun, and not on a JSX prop of that name', () => {
    expect(fires('remaining {Math.max(0, ids.length - 1)} targets are held.', PLURAL_RULE)).toBe(true);
    expect(fires('{turns}/{budget.maxTurns} turns', PLURAL_RULE)).toBe(true);
    expect(fires('<SeriesGroupReview {...props.groupReview} targets={targets} />', PLURAL_RULE)).toBe(false);
    expect(fires('className={`focus-ring inline-flex ${DIALOG_ACTION_HEIGHT_CLASS} items-center rounded`}', PLURAL_RULE)).toBe(false);
  });

  it('is silent on a Tailwind class, which is why the noun needs a hyphen guard', () => {
    expect(fires('<div className="min-h-11 items-center gap-2 rounded" />', PLURAL_RULE)).toBe(false);
    expect(fires('<div className="flex h-11 w-11 items-start" />', PLURAL_RULE)).toBe(false);
  });

  it('is silent on a literal count in a fixed sentence, which is correct English', () => {
    expect(fires("limits: 'Up to 6 requests, 3 model draft attempts and 1 automatic revision.',", PLURAL_RULE)).toBe(false);
    expect(fires("throw new TypeError('A design council seats 1 to 5 roles.');", PLURAL_RULE)).toBe(false);
  });

  it('leaves `stops` alone: an exposure stop is a unit, and takes fractions', () => {
    expect(fires('return `Balance ${candidate.balanceMillistops / 1000} stops`;', PLURAL_RULE)).toBe(false);
  });

  it('does not fire on the alias lists, which carry a count but render nothing', () => {
    // `Document.ts` and `layerStyleMeta.ts` push BOTH `N effect` and `N effects`
    // so either query matches, and `commandAliases.ts` keeps the ASCII `3x3` for
    // the same reason. All three are recorded in COPY_SPLIT_BACKLOG; this asserts
    // the gate stays silent on them as they stand.
    const aliasFiles = readShippingSources().filter(({ file }) => (
      file === 'src/model/Document.ts'
      || file === 'src/lib/layer/layerStyleMeta.ts'
      || file === 'src/lib/command/commandAliases.ts'
    ));
    expect(aliasFiles).toHaveLength(3);
    expect(collectViolations(buildRules(CONFIG_SOURCE), aliasFiles)).toEqual([]);
  });
});

describe("rule 16's AST arm: the noun after an adjective", () => {
  const astFires = (source: string, file = 'src/ui/fixture.tsx'): boolean => (
    barePluralAfterAdjectiveViolations([{ file, source }]).length > 0
  );

  it('parses TypeScript generics without treating subsequent methods as JSX text', () => {
    const source = 'const withValue = <T>(action: () => T): T => action();\n'
      + 'function snapshot() { const methods = []; return { methods }; }';
    expect(astFires(source, 'src/ui/fixture.tsx')).toBe(true);
    expect(astFires(source, 'src/ui/fixture.ts')).toBe(false);
    expect(astFires('const label = `${n} nested layers`;', 'src/ui/fixture.ts')).toBe(true);
    expect(astFires('const view = <p>{count} selected layers</p>;', 'src/ui/fixture.tsx')).toBe(true);
  });

  it('sees the shapes the line arm admits it misses', () => {
    expect(astFires("const label = count.toString() + ' nested layers';")).toBe(true);
    expect(astFires('const label = `${stats.groupCount} empty groups`;')).toBe(true);
    expect(astFires('const view = <p>{count} selected layers</p>;')).toBe(true);
  });

  it('leaves the bare noun to the line arm, so no site is reported twice', () => {
    expect(astFires('const label = `${stats.groupCount} groups`;')).toBe(false);
    expect(astFires('const view = <p>{count} layers</p>;')).toBe(false);
  });

  it('stops at a preposition: a subset of the layers is not a count of them', () => {
    expect(astFires('const label = `${shown} of the layers`;')).toBe(false);
    expect(astFires('const label = `${shown} per 100 documents`;')).toBe(false);
  });

  it('is silent on a literal count in a fixed sentence and on a fixed cap', () => {
    expect(astFires("const limits = 'Up to 6 supported layers.';")).toBe(false);
  });

  it('is silent when a `=== 1` branch already chose the wording', () => {
    expect(astFires("const label = n === 1 ? '1 saved project' : n.toString() + ' saved projects';")).toBe(false);
  });

  it('stops at the end of the clause the count governs', () => {
    expect(astFires('const label = `${views} views · listed steps only`;')).toBe(false);
  });

  it('is silent on a Tailwind class, where a hyphen makes another word', () => {
    expect(astFires('const c = `inline-flex ${HEIGHT} shrink-0 items-center rounded`;')).toBe(false);
  });

  it('is silent once the site goes through countNoun', () => {
    expect(astFires("const label = countNoun(groups, 'empty group');")).toBe(false);
  });

  it('holds the shipping tree at its recorded backlog, in both directions', async () => {
    // The rule subtracts its own backlog, so a clean tree IS the assertion in
    // one direction; the ratchet's other direction is the rule's own job, and
    // it reports a file that has dropped below its number as a violation. What
    // is asserted here is that every recorded file still exists to be measured,
    // so an entry cannot outlive the file it excuses.
    const shipping = readShippingSources();
    const paths = new Set(shipping.map(({ file }) => file));

    for (const file of Object.keys(BARE_PLURAL_AST_BACKLOG)) {
      expect(paths.has(file), file + ' is recorded in the backlog but is not in the tree').toBe(true);
    }
    // One file per call, yielding between files: every hit and every ratchet
    // entry depends on its own file only, so the union is the whole-tree result.
    const found: ReturnType<typeof barePluralAfterAdjectiveViolations> = [];
    for (const entry of shipping) {
      if (!(entry.file in BARE_PLURAL_AST_BACKLOG) && readRecord().has(entry.file, entry.source)) continue;
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      found.push(...barePluralAfterAdjectiveViolations([entry]));
    }
    expect(found).toEqual([]);
    // Parses every shipping source; on a loaded machine this takes well over the default 30 s.
  }, 120_000);
});

describe('a button natively disabled by its own busy flag (rule 18)', () => {
  const file = 'src/ui/fixture/Fixture.tsx';
  const busyHits = (source: string, path = file, backlog: Readonly<Record<string, number>> = {}) => (
    busyDisabledViolations([{ file: path, source }], backlog)
  );

  it('flags a button disabled by the flag its own click sets', () => {
    const hits = busyHits('const view = <button disabled={busy} onClick={() => setBusy(true)}>Save</button>;');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.rule).toBe(BUSY_DISABLED_RULE);
  });

  it('flags a *Button component when the file sets the flag anywhere, before or after the element', () => {
    expect(busyHits('const view = <IconButton disabled={saving || !x} label="Save" />;\nfunction go() { setSaving(true); }')).toHaveLength(1);
    expect(busyHits('function go() { setSaving(true); }\nconst view = <IconButton disabled={saving || !x} label="Save" />;')).toHaveLength(1);
  });

  it('allows the repair, aria-disabled, on the same flag', () => {
    expect(busyHits('const view = <button aria-disabled={busy} onClick={() => setBusy(true)}>Save</button>;')).toEqual([]);
  });

  it('allows a disabled condition no busy setter drives', () => {
    expect(busyHits('const view = <button disabled={!document}>Save</button>;')).toEqual([]);
    expect(busyHits('const view = <button disabled={busy}>Save</button>;\nsetBusy(false);')).toEqual([]);
  });

  it('allows disabled={false}, a literal non-refusal', () => {
    expect(busyHits('const view = <button disabled={false} onClick={() => setBusy(true)}>Save</button>;')).toEqual([]);
  });

  it('reads button tags only', () => {
    expect(busyHits('const view = <input disabled={busy} onChange={() => setBusy(true)} />;')).toEqual([]);
  });

  it('ignores the excluded paths another session is converting, and anything outside src/ui', () => {
    const source = 'const view = <button disabled={busy} onClick={() => setBusy(true)}>Save</button>;';
    for (const path of [
      'src/ui/panels/recorded-lazy/RecordedAskModelCard.tsx',
      'src/ui/projects/recorded-lazy/Anything.tsx',
      'src/ui/projects/project-methods-lazy/ProjectRoleMethods.tsx',
      'src/ui/projects/ProjectRunAutomationPanel.tsx',
      'src/lib/Fixture.tsx',
    ]) expect(busyHits(source, path), path).toEqual([]);
    expect(busyHits(source, 'src/ui/projects/project-methods-lazy/ProjectMethodsHome.tsx')).toHaveLength(1);
  });

  it('holds a backlogged file at its exact count, failing both ways', () => {
    const two = 'const a = <button disabled={busy}>A</button>;\nconst b = <button disabled={busy}>B</button>;\nsetBusy(true);';
    expect(busyHits(two, file, { [file]: 2 })).toEqual([]);
    expect(busyHits(two, file, { [file]: 1 })).toHaveLength(1);
    const lowered = busyHits(two, file, { [file]: 3 });
    expect(lowered).toHaveLength(1);
    expect(lowered[0]?.rule).toContain('Lower this entry to 2');
  });

  it('records only files that exist, in scope, at a positive count', () => {
    const paths = new Set(readShippingSources().map((entry) => entry.file));
    for (const [path, count] of Object.entries(BUSY_DISABLED_BACKLOG)) {
      expect(paths.has(path), path + ' is recorded in the backlog but is not in the tree').toBe(true);
      expect(count).toBeGreaterThan(0);
    }
  });
});

describe('a silent clamp (rule 19)', () => {
  const clampHits = (source: string) => silentClampViolations([{ file: 'src/ui/fixture/Fixture.tsx', source }], {});

  it('flags a bounded DraftNumberInput with no onClamp, and one that spreads its props', () => {
    const hits = clampHits('const view = <DraftNumberInput value={v} min={1} onCommit={set} />;');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.rule).toBe(SILENT_CLAMP_RULE);
    expect(clampHits('const view = <DraftNumberInput {...props} />;')).toHaveLength(1);
  });

  it('allows one that passes onClamp', () => {
    expect(clampHits('const view = <DraftNumberInput value={v} max={9} onClamp={note} onCommit={set} />;')).toEqual([]);
  });

  it('allows one with no bounds', () => {
    expect(clampHits('const view = <DraftNumberInput value={v} onCommit={set} />;')).toEqual([]);
  });

  it('records only files that exist', () => {
    const paths = new Set(readShippingSources().map((entry) => entry.file));
    for (const path of Object.keys(SILENT_CLAMP_BACKLOG)) expect(paths.has(path), path).toBe(true);
  });
});

describe('the copy-split backlog ratchet (rules 14 and 16)', () => {
  it('gives each rule its own map, so a rule stays clean when it runs alone', () => {
    // A shared map made every copy rule report its siblings' files as
    // under-counted whenever it ran without them, which turned "rule 15 is
    // clean" into a statement that depended on who else was in the room.
    expect(DIMENSION_RULE.backlog).toBeDefined();
    expect(PLURAL_RULE.backlog).toBeDefined();
    expect(ARROW_RULE.backlog).toBeUndefined();
    expect(collectViolations([ARROW_RULE], readShippingSources())).toEqual([]);
  });

  it('holds a file absent from the map at zero', () => {
    expect(collectViolations([DIMENSION_RULE], [
      { file: 'src/ui/NotInTheBacklog.tsx', source: "const s = w + ' x ' + h;" },
    ])).toHaveLength(1);
  });

  it('allows exactly the recorded count in a backlogged file, and no more', () => {
    const file = 'src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts'; // recorded at 1
    expect(collectViolations([DIMENSION_RULE], [
      { file, source: 'return `${width}x${height}`;' },
    ])).toEqual([]);
    expect(collectViolations([DIMENSION_RULE], [
      { file, source: 'return `${width}x${height}`;\nreturn `${a}x${b}`;' },
    ])).toHaveLength(1);
  });

  it('fails when a file drops BELOW its recorded count, so the map ratchets down', () => {
    const violations = collectViolations([DIMENSION_RULE], [
      { file: 'src/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan.ts', source: 'return `${width}-${height}`;' },
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toContain('Lower that entry to 0');
  });

  it("does not let one rule's backlog silence another rule in the same file", () => {
    // `Document.ts` is recorded for the plural rule only; an ASCII dimension
    // appearing there must still fail.
    expect(collectViolations([DIMENSION_RULE], [
      { file: 'src/model/Document.ts', source: "const s = w + ' x ' + h;" },
    ])).toHaveLength(1);
  });
});

describe('blankLineComments', () => {
  it('blanks a trailing comment without moving any column', () => {
    const blanked = blankLineComments('const a = 1; // 3x3 Sobel');
    expect(blanked).toBe('const a = 1;             ');
    expect(blanked).toHaveLength('const a = 1; // 3x3 Sobel'.length);
  });

  it('leaves a `//` that lives inside a string alone', () => {
    const source = "const url = 'https://example.com/a x b';";
    expect(blankLineComments(source)).toBe(source);
  });

  it('preserves the line count', () => {
    expect(blankLineComments('a; // x\nb; // y\nc;').split('\n')).toHaveLength(3);
  });
});


describe('Graphite control contrast', () => {
  const tokens = readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

  it('distinguishes ordinary fills and restores 3:1 boundaries on request', () => {
    expect(graphiteControlContrasts(tokens, styles).failures).toEqual([]);
  });

  it('rejects an inset fill that disappears into the panel', () => {
    expect(graphiteControlContrasts(tokens.replace('--bg-input: #151517', '--bg-input: #2c2c2e'), styles).failures)
      .toContain('panel inset fill is below 1.30:1');
  });

  it('rejects the absence of the increased contrast outline', () => {
    expect(graphiteControlContrasts(tokens, styles.replaceAll('@media (prefers-contrast: more)', '@media (prefers-contrast: less)')).failures)
      .toContain('increased contrast must restore control outlines');
  });
});


describe('Ask signature contrast', () => {
  const tokens = readFileSync(new URL('../src/theme/tokens.css', import.meta.url), 'utf8');

  it('keeps labels and frames legible in both themes', () => {
    expect(askContrasts(tokens).failures).toEqual([]);
    expect(askContrasts(tokens).measurements).toHaveLength(14);
  });

  it('rejects a bright label on the coral action fill', () => {
    expect(askContrasts(tokens.replace('--on-ask-action: #2a160e', '--on-ask-action: #ffffff')).failures)
      .toContain('dark Ask action label is below 4.5:1');
  });
});
