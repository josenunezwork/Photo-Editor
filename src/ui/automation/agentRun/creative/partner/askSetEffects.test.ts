// The Ask set's effects follow one standard. A cleanup undoes only what its own set-up did; work a person started (a
// preparation, an engine run, kept records, image URLs) is cancelled only through `useRealUnmount`, which never fires
// on StrictMode's rehearsal or a hot reload. This reads the set's sources as text and fails on any other cleanup that
// cancels (`.abort(`, `.dispose(`, `.clear(`, `revoke…(`) or any cleanup-only effect, unless it is listed below.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PARTNER = resolve(process.cwd(), 'src/ui/automation/agentRun/creative/partner');
/** The set's sources: every `useAskSet*` hook, the runtime that mounts the controller, and the host's deferred door. */
const SET_EFFECT_SOURCES = [
  'useAskSetController.ts', 'useAskSetEngine.ts', 'useAskSetFollowUps.ts', 'useAskSetInspection.ts', 'useAskSetKeepUndo.ts',
  'useAskSetOwnWish.ts', 'useAskSetPreparation.ts', 'useAskSetReviewLeave.ts', 'useAskSetScope.ts', 'useAskSetSession.ts', 'useAskSetTiles.ts', 'AskSetRuntime.tsx',
  'useDeferredAskSet.tsx', 'host/useAskSetFixIngress.ts',
];

/**
 * Cancelling cleanups still to move behind `useRealUnmount`; the list may only shrink. Each entry names a line unique
 * to its cleanup.
 * - The controller's unmount teardown runs at once (kept so by choice: nothing it owns outlives the unmount's
 *   commit). A hot reload therefore stops the set's engine runs and revokes its image URLs while its tiles stay.
 */
const CANCELLING_CLEANUP_BACKLOG: readonly { readonly file: string; readonly marker: string }[] = [
  { file: 'useAskSetController.ts', marker: 'abortEngineRuns(engineAbortsRef.current);' },
];

/** Cleanup-only effects that undo another effect's set-up, which runs again after every rehearsal. */
const CLEANUP_ONLY_ALLOWED: readonly { readonly file: string; readonly marker: string }[] = [
  ...CANCELLING_CLEANUP_BACKLOG,
  // The grid publication: the layout effect above it publishes again on every set-up.
  { file: 'useAskSetController.ts', marker: 'publishAskSetGrid(null)' },
  // The controller binding: the layout effect above it binds again on every render.
  { file: 'AskSetRuntime.tsx', marker: 'bind(null)' },
];

interface Effect { readonly file: string; readonly body: string; readonly cleanups: readonly string[]; readonly cleanupOnly: boolean }

/** The text inside the parentheses that open at `open`; strings and comments are not special-cased (none needs it). */
function balanced(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error('unbalanced effect call');
}

function effectsOf(file: string): Effect[] {
  const text = readFileSync(resolve(PARTNER, file), 'utf8');
  return [...text.matchAll(/\buse(?:Layout)?Effect\(/gu)].map(match => {
    const body = balanced(text, match.index + match[0].length - 1).replace(/,\s*\[[^\]]*\]\s*$/u, '');
    const cleanupOnly = /^\s*\(\) => \(\) =>/u.test(body);
    const cleanups = cleanupOnly ? [body] : [...body.matchAll(/return \(\) =>/gu)].map(found => body.slice(found.index));
    return { file, body, cleanups, cleanupOnly };
  });
}

const CANCELS = /\.abort\(|\.dispose\(|\.clear\(|\brevoke\w*\(/u;
const listed = (list: readonly { readonly file: string; readonly marker: string }[], effect: Effect) =>
  list.some(entry => entry.file === effect.file && effect.body.includes(entry.marker));

describe('Ask set effects', () => {
  it('lists every useAskSet* source', () => {
    const unlisted = readdirSync(PARTNER, { recursive: true, encoding: 'utf8' })
      .filter(path => /(?:^|\/)useAskSet\w*\.tsx?$/u.test(path) && !path.includes('.test.') && !SET_EFFECT_SOURCES.includes(path));
    expect(unlisted).toEqual([]);
  });

  it('cancels work a person started only through useRealUnmount', () => {
    const effects = SET_EFFECT_SOURCES.flatMap(effectsOf);
    expect(effects.length).toBeGreaterThan(8);
    const cancelling = effects.filter(effect => effect.cleanups.some(cleanup => CANCELS.test(cleanup)));
    expect(cancelling.filter(effect => !listed(CANCELLING_CLEANUP_BACKLOG, effect)).map(effect => `${effect.file}: ${effect.body.slice(0, 80)}`)).toEqual([]);
    // A fixed entry leaves the backlog.
    for (const entry of CANCELLING_CLEANUP_BACKLOG) {
      expect(cancelling.filter(effect => listed([entry], effect)), entry.marker).toHaveLength(1);
    }
    const cleanupOnly = effects.filter(effect => effect.cleanupOnly);
    expect(cleanupOnly.filter(effect => !listed(CLEANUP_ONLY_ALLOWED, effect)).map(effect => `${effect.file}: ${effect.body.slice(0, 80)}`)).toEqual([]);
    for (const entry of CLEANUP_ONLY_ALLOWED) expect(cleanupOnly.filter(effect => listed([entry], effect)), entry.marker).toHaveLength(1);
  });

  it('the controller cancels its preparation through useRealUnmount, and the runtime starts a request only by taking it', () => {
    const controller = readFileSync(resolve(PARTNER, 'useAskSetController.ts'), 'utf8');
    expect(controller.match(/useRealUnmount\(/gu)).toHaveLength(1);
    // The controller's hooks (split out of it) hold no second liveness guard either.
    for (const file of SET_EFFECT_SOURCES.filter(name => name.startsWith('useAskSet'))) {
      const text = readFileSync(resolve(PARTNER, file), 'utf8');
      expect(text, file).not.toMatch(/queueMicrotask|mountGenerationRef|liveRef/u);
      if (file !== 'useAskSetController.ts') expect(text, file).not.toMatch(/useRealUnmount\(/u);
    }
    const runtime = readFileSync(resolve(PARTNER, 'AskSetRuntime.tsx'), 'utf8');
    expect(runtime).toContain('takeAskSetRequest(request)');
    expect(runtime).not.toMatch(/started\.current|useRef<AskSetRequest/u);
  });
});
