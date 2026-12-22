import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';


import * as proseAdmission from '@/theme/proseAdmission';


import {
  BARE_PLURAL_AST_BACKLOG,
  barePluralAfterAdjectiveViolations,
  BUSY_DISABLED_RULE,
  busyDisabledViolations,
  SILENT_CLAMP_RULE,
  silentClampViolations,
  type Rule,
  ELEVATED_PROSE_RULE,
  PROHIBITED_NAMING_HOST_RULE,
  TOOLTIP_OVER_DISABLED_RULE,
  elevatedProseViolations,
  prohibitedNamingHostViolations,
  tooltipOverDisabledViolations,
  bareVarColorTokens,
  buildRules,
  collectViolations,
  collectUiContractViolations,
  collectUiContractViolationsAsync,
  fixedPaletteColorPattern,
  openShippingRecord,
  readSourceFiles,
  readTailwindConfigSource,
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

  it('leaves the shipped tree clean', () => {
    const violations = collectViolations(buildRules(CONFIG_SOURCE), readShippingSources(), { skip: readRecord().has, clean: () => undefined });
    expect(violations).toEqual([]);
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
const PLURAL_RULE = ruleMatching('bare plural noun');

describe('the dimension separator (rule 14)', () => {

  it('fires on all four spellings of an ASCII dimension', () => {
    expect(fires("const s = w.toString() + ' x ' + h.toString() + ' px';", DIMENSION_RULE)).toBe(true);
    expect(fires("const s = size.toString() + 'x' + size.toString();", DIMENSION_RULE)).toBe(true);
    expect(fires('const s = `${width}x${height}`;', DIMENSION_RULE)).toBe(true);
    expect(fires("const s = '1600 x 1000 transparent';", DIMENSION_RULE)).toBe(true);
    expect(fires("const s = '3x3';", DIMENSION_RULE)).toBe(true);
  });
});

describe('the bare plural after a count (rule 16)', () => {
  it('fires on both computed forms', () => {
    expect(fires('return `${stats.groupCount} groups`;', PLURAL_RULE)).toBe(true);
    expect(fires("return count.toString() + ' layers';", PLURAL_RULE)).toBe(true);
  });
});

describe("rule 16's AST arm: the noun after an adjective", () => {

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
});

describe('a silent clamp (rule 19)', () => {
  const clampHits = (source: string) => silentClampViolations([{ file: 'src/ui/fixture/Fixture.tsx', source }], {});

  it('flags a bounded DraftNumberInput with no onClamp, and one that spreads its props', () => {
    const hits = clampHits('const view = <DraftNumberInput value={v} min={1} onCommit={set} />;');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.rule).toBe(SILENT_CLAMP_RULE);
    expect(clampHits('const view = <DraftNumberInput {...props} />;')).toHaveLength(1);
  });
});

describe('the copy-split backlog ratchet (rules 14 and 16)', () => {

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
