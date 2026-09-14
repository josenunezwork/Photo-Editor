import { describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';

import {
  type Rule,
  DEAD_CONTROL_BORDER_RULE,
  NON_CONFIG_ALPHA_UNSAFE_COLORS,
  bareVarColorTokens,
  blankBlockComments,
  buildRules,
  collectViolations,
  collectUiContractViolations,
  fixedPaletteColorPattern,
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
  it('has no contract violations', () => {
    expect(collectUiContractViolations(buildRules(CONFIG_SOURCE), readShippingSources())).toEqual([]);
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
    const violations = collectViolations(buildRules(CONFIG_SOURCE), readShippingSources());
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
