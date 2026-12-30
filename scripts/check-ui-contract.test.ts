import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';


import * as proseAdmission from '@/theme/proseAdmission';


import {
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
  collectViolations,
  fixedPaletteColorPattern,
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

function fires(line: string, rule: Rule = RULE): boolean {
  return collectViolations([rule], [{ file: 'fixture.tsx', source: line }]).length === 1;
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
