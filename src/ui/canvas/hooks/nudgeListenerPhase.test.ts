/**
 * The Move-tool nudge listener must stay on the BUBBLE phase.
 *
 * Why this deserves a test rather than a comment:
 *
 * The nudge handler is bound to `window` and moves the active layer on the
 * arrow keys. Every focusable control in the app that owns arrow keys — the
 * dock and pro-split resize separators, `ScrubValue`, Radix `Slider` — is
 * protected from it by exactly one mechanism: the control calls
 * `preventDefault()`, React's root-delegated listener runs FIRST, and this
 * handler bails on `event.defaultPrevented`.
 *
 * That ordering is the whole protection, and it only holds on the bubble phase.
 * A capture-phase `window` listener runs BEFORE React's root delegation, so
 * `defaultPrevented` would still be false when this handler reads it, and every
 * one of those controls would start nudging the user's layer while the operator
 * was adjusting a slider. Nothing else would fail: no type error, no unit test,
 * no console warning. The layer would just move.
 *
 * Capture-phase keydown is an ESTABLISHED PATTERN in this codebase
 * (`AppShell.tsx:658`, `CullMode.tsx:353` both pass `true`), so a future edit
 * following the local style is a realistic way to reach the broken state — this
 * is not a hypothetical.
 *
 * Measured evidence that the ordering is what protects these controls: before
 * the boundary attribute was added, the dock resize handle leaked ArrowUp into
 * the nudge (layer moved y 0 → −1) while ArrowLeft — the axis the handle itself
 * handled and prevented — was already safe. Same listener, same key type, and
 * the only difference was whether `preventDefault()` had run first.
 *
 * If this test fails because the nudge genuinely needs capture phase, the fix
 * is NOT to relax the test. It is to give every affected control the
 * `data-automation-workspace-host` boundary attribute (or an equivalent
 * explicit guard) so protection no longer depends on listener ordering.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'useCanvasInteraction.ts'),
  'utf8',
);

describe('Move-tool nudge listener phase', () => {
  it('binds keydown on window without capture, so defaultPrevented still protects arrow-owning controls', () => {
    const registrations = [
      ...source.matchAll(/(?:window\.addEventListener\(|addCanvasKeyListener\(\s*window\s*,)\s*'keydown'\s*,\s*([A-Za-z0-9_$]+)\s*(,[^)]*)?\)/g),
    ];

    // If this is 0 the listener moved or was renamed; the guard must move with
    // it rather than silently passing against a file that no longer binds it.
    expect(registrations.length).toBeGreaterThan(0);

    for (const match of registrations) {
      const trailingArgs = (match[2] ?? '').trim();
      // Bubble phase means either no third argument at all, or an options
      // object that does not turn capture on.
      expect(trailingArgs).not.toMatch(/true/);
      expect(trailingArgs).not.toMatch(/capture\s*:\s*true/);
    }
  });

  it('still reads defaultPrevented, which is the guard the phase makes meaningful', () => {
    // Phase alone is not the protection — the bail-out has to exist too. Both
    // halves are required, and each is useless without the other.
    expect(source).toMatch(/event\.defaultPrevented/);
  });
});
