/**
 * Where a person stops complaining, found by looking at results of the work half from bad to good, and written down before
 * anything was counted. What comes out softer than the photo was is wrong, and so is what comes out harder.
 */
import type { Kind } from './detailCases';
import type { Reading } from './detailMeasure';

/** The first thing a person would say against the result, or null when they would leave it. */
export function complaint(kind: Kind, before: Reading, now: Reading): string | null {
  const good = kind.startsWith('nothing wrong'), sharpens = /soft|moved/u.test(kind), cleans = /grain|saved/u.test(kind), enlarges = /size/u.test(kind);
  if (now.edges > 1.3 || now.texture > 1.4) return 'too hard';
  if (now.halo > 5) return 'rims beside edges';
  // Skin, cloth and leaves smoother than in the photo as it was, by the mend and not by the damage.
  if (now.texture < Math.min(good ? 0.9 : 0.6, before.texture * 0.85)) return 'texture gone';
  if (now.color > before.color + 1.5) return 'other color';
  if (cleans && now.specks > 20 && now.specks > before.specks * 0.05) return 'colored specks';
  if (cleans && now.grain > 1.8) return 'grain left';
  if (cleans && now.blotches > 1.9) return 'color blotches left';
  if (sharpens && now.edges < 0.45) return 'still soft';
  // Four times larger cannot be sharp again; it must be clean, and clearer than plain enlarging.
  if (enlarges && now.edges < (kind === 'half the size' ? 0.45 : before.edges * 1.25)) return 'no clearer';
  if (!good && now.apart > before.apart * 1.03) return 'worse than nothing';
  return null;
}
