import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/*
 * Motion and the keyboard focus ring are one system each (docs/DESIGN_SYSTEM.md). These scans hold every screen to it:
 * durations and curves come from the tokens, anything that moves has a still form, and nothing hides the browser's
 * outline without drawing a ring in its place. The fade of an unavailable control is one value too.
 */

const root = resolve(__dirname, '../..');
const tracked = (...globs: string[]): string[] => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...globs], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter(file => file && !/\.test\.tsx?$/.test(file) && !file.includes('/testing/'));
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8');

/** Source with comments blanked (line numbers kept), so prose about a duration is never read as one. */
const code = (file: string): string => read(file)
  .replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
  .replace(/^\s*\/\/.*$/gm, '');

const UI = tracked('src/ui/*.ts', 'src/ui/*.tsx').map(file => ({ file, text: code(file) }));
const SHEETS = tracked('src/*.css').map(file => ({ file, text: code(file) }));

function hits(sources: readonly { file: string; text: string }[], pattern: RegExp, allowed: readonly string[] = []): string[] {
  return sources.filter(({ file }) => !allowed.includes(file)).flatMap(({ file, text }) =>
    [...text.matchAll(pattern)].map(match => `${file}:${String(text.slice(0, match.index).split('\n').length)} ${match[0]}`));
}

describe('motion comes from the tokens', () => {
  it('scans the real tree', () => {
    expect(UI.length).toBeGreaterThan(500);
    expect(SHEETS.length).toBeGreaterThanOrEqual(6);
  });

  it('names no one-off duration in a class: duration-150 (the hover token) or a var()', () => {
    expect(hits(UI, /(?<![\w-])!?duration-(?:(?!150\b)\d+|\[[\d.]+m?s\])/g)).toEqual([]);
    expect(hits(UI, /(?<![\w-])!?(?:ease-linear\b|ease-\[cubic-bezier)/g)).toEqual([]);
  });

  it('names no one-off duration in an inline transition or a Web Animation', () => {
    expect(hits(UI, /(?<![\w.$}])[\d.]+m?s (?:var\(|cubic-bezier|ease|linear|\$\{)/g)).toEqual([]);
    expect(hits(UI, /\.animate\??\.?\([^;]*?\bduration: ?[\d_]{2,}/g)).toEqual([]);
  });

  it('spells a curve only in motion.ts', () => {
    // Before wipes across the whole photo and back, so its curve is symmetric; nothing in the chrome moves like that.
    const allowed = ['src/ui/primitives/motion.ts', 'src/ui/automation/agentRun/creative/partner/AskBeforePreview.tsx'];
    expect(hits(UI, /cubic-bezier\(|--ease-pro\b/g, allowed)).toEqual([]);
  });

  it('gives a stylesheet no literal duration or curve outside tokens.css', () => {
    const sheets = SHEETS.filter(({ file }) => file !== 'src/theme/tokens.css')
      .map(({ file, text }) => ({ file, text: text.replace(/[^;{}]*!important/g, '').replace('mo-tick 220ms', '') }));
    expect(hits(sheets, /(?:transition|animation)[\w-]*:[^;}]*?(?<![\w.-])(?!0m?s)[\d.]+m?s\b/g)).toEqual([]);
    expect(hits(sheets, /cubic-bezier\(/g)).toEqual([]);
  });

  it('colours every button at one hover speed, with or without the press dip', () => {
    const motion = read('src/theme/motion.css');
    expect(motion).toContain('--mo-hover:var(--motion-fast)');
    expect(/:root \.mo-press\{([^}]*)\}/.exec(motion)?.[1]).toBe('transition:transform var(--mo-press),background-color var(--mo-hover),color var(--mo-hover),border-color var(--mo-hover);transition-timing-function:var(--ease-out)');
    const config = read('tailwind.config.js');
    expect(config).toContain("DEFAULT: 'var(--motion-fast)'");
    expect(config).toContain("DEFAULT: 'var(--ease-out)'");
  });
});

describe('everything that moves has a reduced-motion form', () => {
  it('shortens every CSS animation and transition, pseudo-elements included', () => {
    const base = read('src/index.css');
    expect(base).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{\s*animation-duration: 0\.01ms !important;\s*animation-iteration-count: 1 !important;\s*transition-duration: 0\.01ms !important;/);
  });

  it('lets no class or sheet outrank that rule with its own !important motion', () => {
    expect(hits(UI, /(?<=[\s'"`:])!(?:animate|transition|duration)-[\w[\]().-]+/g).filter(hit => !/-none$/.test(hit))).toEqual([]);
    expect(hits(SHEETS, /(?:transition|animation)[\w-]*:[^;}]*!important/g).filter(hit => !/0\.01ms|: none|iteration-count: 1/.test(hit))).toEqual([]);
  });

  it('checks the preference in every file that moves something the stylesheet cannot reach', () => {
    // Web Animations, SMIL and scripted smooth scrolling ignore the rule above. `still` is the family's prop name for it.
    const moves = /\.animate\??\.?\(|<animate|\brepeatCount=|(?:behavior: |\? 'auto' : )[^,;\n]*'smooth'/;
    const checks = /motionStill|useMotionStill|[rR]educedMotion|REDUCED_MOTION|prefers-reduced-motion|\bstill\b/;
    const scripted = UI.filter(({ text }) => moves.test(text));
    expect(scripted.length).toBeGreaterThan(30);
    expect(scripted.filter(({ text }) => !checks.test(text)).map(({ file }) => file)).toEqual([]);
  });
});

/** Focusable things that show focus another way. Each needs its reason; a new entry is a design decision. */
const NO_RING: Readonly<Record<string, string>> = {
  'src/ui/automation/agentRun/creative/partner/AskComposer.tsx textarea': 'The composer surface lights when its field has focus.',
  'src/ui/layout/CommandPalette.tsx input': 'The dialog\'s one text field, focused for as long as it is open; the caret shows it.',
  'src/ui/panels/effect-settings-reuse-lazy/EffectSettingsReuse.tsx input': 'Its frame carries focus-ring-within.',
  'src/ui/primitives/SearchInput.tsx input': 'Its frame carries focus-ring-within.',
  'src/ui/projects/project-methods-lazy/ProjectMethodRequest.tsx textarea': 'Its surface carries focus-ring-within.',
  'src/ui/canvas/CanvasView.tsx div': 'The divider\'s knob draws the ring (group-focus-visible).',
  'src/ui/canvas/overlay/ResultSplitCompare.tsx div': 'The divider\'s knob draws the ring (group-focus-visible).',
  'src/ui/automation/agentRun/generalImage/GeneralImageCompareView.tsx div': 'The divider\'s knob draws the ring (group-focus-visible).',
  'src/ui/projects/project-methods-lazy/ProjectMethodInspectorViewport.tsx div': 'CompareGrip draws the ring (group-focus-visible).',
  'src/ui/primitives/compareSplitControls.tsx div': 'CompareGrip draws the ring (group-focus-visible).',
  'src/ui/panels/properties/custom/WaveScope.tsx div': 'The handle\'s dot draws the ring (group-focus-visible).',
};

describe('one keyboard focus ring', () => {
  const RING = /focus-ring|focus-visible:shadow-\[inset_0_0_0_2px_var\(--accent-hover\)\]|focus-within:shadow-\[inset_0_0_0_2px_var\(--accent-hover\)\]/;
  const elements = UI.filter(({ file, text }) => file.endsWith('.tsx') && /(?<![\w-])outline-none/.test(text)).flatMap(({ file }) => {
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found: { key: string; line: number; className: string; focusTarget: boolean }[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const attribute = (name: string) => node.attributes.properties.find((item): item is ts.JsxAttribute => ts.isJsxAttribute(item) && item.name.getText() === name)?.initializer?.getText() ?? '';
        const className = attribute('className');
        const tag = node.tagName.getText();
        // A plain box takes no focus, so an outline-none on it hides nothing. Spread props may carry a tabIndex.
        const focusable = /^(?:[A-Z]|(?:input|textarea|select|button|a|summary)$)/.test(tag) || attribute('tabIndex') !== '' || node.attributes.properties.some(ts.isJsxSpreadAttribute);
        if (focusable && /(?<![\w-])outline-none/.test(className)) {
          found.push({ key: `${file} ${tag}`, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, className,
            // A heading, notice or dialog body that script focuses so a reader lands there; Tab never stops on it.
            focusTarget: attribute('tabIndex') === '{-1}' || tag.endsWith('.Content') });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return found;
  });

  it('hides the outline only where a ring, a frame or a knob shows focus instead', () => {
    expect(elements.length).toBeGreaterThan(20);
    const bare = elements.filter(item => !item.focusTarget && !RING.test(item.className) && !(item.key in NO_RING));
    expect(bare.map(item => `${item.key}:${String(item.line)}`)).toEqual([]);
  });

  it('keeps no stale exception', () => {
    const present = new Set(elements.map(item => item.key));
    expect(Object.keys(NO_RING).filter(key => !present.has(key))).toEqual([]);
  });

  it('hides the outline in no shared class string that lacks the ring', () => {
    // Strings outside JSX: recipes and prop objects. Dialog surfaces and bodies are focused by script only.
    const allowed = ['src/ui/primitives/dialogLayout.tsx', 'src/ui/automation/agentRun/workspace/AgentWorkspaceShell.tsx', 'src/ui/layout/AppShell.tsx'];
    const strings = UI.filter(({ file }) => !allowed.includes(file)).flatMap(({ file, text }) => text.split('\n')
      .flatMap((line, index) => /^\s*(?:(?:export )?const [A-Za-z_]+(?:: \w+)? = |className: |[+]? ?)['"`][^'"`]*(?<![\w-])outline-none/.test(line) && !RING.test(line) ? [`${file}:${String(index + 1)}`] : []));
    expect(strings).toEqual([]);
  });

  it('draws it with the shared classes, not with a second ring of its own', () => {
    // A split divider's knob is the one other drawing: compareSplitHandleRing.contract.test.ts holds the four alike.
    expect(hits(UI, /(?<![\w-])(?:focus|focus-visible|focus-within|has-\[:focus-visible\]|peer-focus-visible):(?:ring|outline)-(?!none)[\w[\]()-]+/g)).toEqual([]);
  });

  it('gives a control with no focus class the same ring, in place of the browser\'s own', () => {
    const css = read('src/index.css');
    expect(css).toMatch(/:where\(:focus-visible\) \{\s*outline: 2px solid var\(--focus-ring-color, var\(--accent-hover\)\);\s*outline-offset: -2px;/);
    expect(css).toMatch(/\.focus-ring-has:has\(:focus-visible\),\n\.peer:focus-visible ~ \.focus-ring-peer \{\n {2}outline: 2px solid var\(--focus-ring-color/);
  });
});

describe('an unavailable control fades by one amount', () => {
  it('spells it opacity-dim, whose value keeps 3:1 in both themes, never a number', () => {
    expect(hits(UI, /disabled[\])]*:!?opacity-(?!dim\b|100\b|0\b)[\w[\].]+/g)).toEqual([]);
    expect(hits(UI, /cursor-not-allowed (?:[\w-]+ )?opacity-(?!dim\b|100\b|0\b)[\w[\].]+/g)).toEqual([]);
    expect(read('src/index.css')).not.toMatch(/:disabled[^{}]*\{[^{}]*opacity: 0\.\d/);
  });
});
