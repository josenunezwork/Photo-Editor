import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * The motion language in docs/DESIGN_SYSTEM.md (Motion), where a scan can hold it: what may be animated, for how long,
 * and that nothing bounces. `motionFocusScan.contract.test.ts` holds the durations and the reduced-motion forms.
 */

const root = resolve(__dirname, '../..');
const read = (file: string): string => readFileSync(resolve(root, file), 'utf8');
const UI = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src/ui/*.ts', 'src/ui/*.tsx'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter(file => file && !/\.test\.tsx?$/.test(file) && !file.includes('/testing/'))
  .map(file => ({ file, text: read(file) }));
const ASK = 'src/ui/automation/agentRun/';
const tokens = read('src/theme/tokens.css');
const css = read('src/index.css');

describe('motion language', () => {
  it('transitions no layout property: progress is ProgressFill, a fold is FoldMotion, a list is ListMotion', () => {
    // A gliding mark is absolutely placed, so its size moves nothing else. Ask's own folds and step dots are its own.
    const found = UI.filter(({ file }) => !file.startsWith(ASK)).flatMap(({ file, text }) =>
      [...text.matchAll(/transition-(?:all\b|\[[^\]]*(?:width|height|left|right|top|bottom|margin|padding|grid|flex|font-size)[^\]]*\])/g)]
        .map(match => `${file} ${match[0]}`));
    expect([...new Set(found)]).toEqual(['src/ui/primitives/ToggleGroup.tsx transition-[transform,width,height]']);
  });

  it('keeps every interface duration at 240 ms or less, and an exit no longer than its enter', () => {
    const ms = (name: string): number => Number(new RegExp(`--${name}: (\\d+)ms`).exec(tokens)?.[1]);
    for (const name of ['motion-fast', 'motion-base', 'motion-slow', 'motion-glide']) expect(ms(name), name).toBeLessThanOrEqual(240);
    expect(ms('motion-fast')).toBeLessThan(ms('motion-base'));
    expect(read('tailwind.config.js')).not.toMatch(/-out': '[\w-]+ var\(--motion-(?!fast)/);
  });

  it('bounces nowhere: no curve leaves the 0 to 1 range', () => {
    const curves = [...(tokens + read('src/ui/primitives/motion.ts')).matchAll(/cubic-bezier\(([^)]+)\)/g)].map(match => match[1]!.split(',').map(Number));
    expect(curves.length).toBeGreaterThan(5);
    expect(curves.filter(curve => curve.some(value => value < 0 || value > 1))).toEqual([]);
  });

  it('feeds a Web Animation a token, never a constant with its own number', () => {
    const own = UI.filter(({ file }) => !file.startsWith(ASK)).flatMap(({ file, text }) =>
      [...text.matchAll(/duration: (\w+_MS)\b/g)].filter(([, name]) => new RegExp(`const ${name!} = [\\d_]+;`).test(text)).map(([, name]) => `${file} ${name!}`));
    // Neither is an entrance or an answer to input: a text caret's blink, and the Ask mark, whose life is Ask's own.
    expect(own).toEqual(['src/ui/canvas/overlay/InlineTextEditor.tsx CARET_BLINK_MS', 'src/ui/primitives/AskMark.tsx ASK_MARK_TWINKLE_MS']);
  });

  it('animates no blur, and loops no Tailwind pulse but the recording light', () => {
    expect(UI.filter(({ text }) => /\.animate\??\.?\([^;]*blur\(/.test(text)).map(({ file }) => file)).toEqual([]);
    expect(UI.filter(({ text }) => /animate-(?:pulse|bounce|ping|spin)\b/.test(text)).map(({ file }) => file)).toEqual(['src/ui/panels/HistoryPanel.tsx']);
  });

  it('grows every popper from its anchor and makes it instant for the keyboard', () => {
    expect(css).toMatch(/:where\(\[data-side\]\[data-state\]\[class\*='animate-pop-'\]\) \{\s*transform-origin: var\(--radix-popper-transform-origin\);/);
    // Duration, not `animation: none`: removing the attribute over an open menu must not replay its entrance.
    expect(css).toMatch(/:root\[data-mo-keys\] :is\(\[data-side\]\[data-state\], \[class\*='animate-palette-'\]\) \{\s*animation-duration: 0\.01ms !important;/);
    expect(read('src/main.tsx')).toContain('installMotionInput();');
  });

  it('folds every disclosure, except one that opens as a floating menu', () => {
    expect(css).toMatch(/details:not\(\[data-fold='none'\]\)\[open\]::details-content \{\s*block-size: auto;\s*overflow: visible;/);
    const floating = UI.filter(({ text }) => text.includes('data-fold="none"')).map(({ file }) => file);
    expect(floating).toEqual(['src/ui/automation/agentRun/creative/partner/AskExperience.tsx']);
  });
});
