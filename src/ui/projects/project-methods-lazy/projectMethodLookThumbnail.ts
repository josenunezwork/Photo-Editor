import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodScalar, GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { Size } from '@/lib/marketplace/types';
import { handBuiltMethodVersion, handBuiltSettingsOf, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN } from './projectMethodHandBuilt';
import { rgbaPreviewDataUrl } from './projectMethodPreviewThumb';

const EDGE = 160;
/** A long, thin canvas keeps at least this short side, or its product would be a few pixels. */
const MIN_EDGE = 64;
const SAMPLE_EDGE = 240;
const MAX_CACHED = 64;

/** Drawn here, so a thumbnail never needs a photo: one warm-toned box with a lit top and a dark outline, on a plain light backdrop. */
function builtInSample(): LocalMethodSource {
  const rgba = new Uint8Array(SAMPLE_EDGE * SAMPLE_EDGE * 4);
  const left = 66, right = 174, top = 42, bottom = 198, outline = 5;
  for (let y = 0; y < SAMPLE_EDGE; y++) for (let x = 0; x < SAMPLE_EDGE; x++) {
    const inside = x >= left && x < right && y >= top && y < bottom;
    const edge = inside && (x < left + outline || x >= right - outline || y < top + outline || y >= bottom - outline);
    const [r, g, b] = !inside ? [246, 246, 246] : edge ? [112, 58, 30] : y < top + 40 ? [226, 152, 98]
      : y < top + 45 ? [112, 58, 30] : [200, 116, 64];
    rgba.set([r!, g!, b!, 255], (y * SAMPLE_EDGE + x) * 4);
  }
  return { width: SAMPLE_EDGE, height: SAMPLE_EDGE, rgba, identity: 'built-in-look-sample', revision: '1',
    decoder: 'built-in', orientation: 1, profile: 'srgb' };
}

function thumbnailSize({ width, height }: Size): Size {
  const scale = EDGE / Math.max(width, height);
  return { width: Math.max(MIN_EDGE, Math.round(width * scale)), height: Math.max(MIN_EDGE, Math.round(height * scale)) };
}

async function render(version: GeneralImageMethodVersion, parameters: Readonly<Record<string, GeneralImageMethodScalar>>): Promise<string | null> {
  const settings = handBuiltSettingsOf(version);
  if (!settings) return null;
  const margin = typeof parameters.margin === 'number' && parameters.margin >= HAND_BUILT_MIN_MARGIN && parameters.margin <= HAND_BUILT_MAX_MARGIN
    ? parameters.margin : settings.margin;
  // Rebuilt from its settings on today's steps, so a look saved by an older version still draws. What only acts on
  // particular photos (logos, margin text, learned steps, matching a reference photo) has nothing to act on here.
  const small = await handBuiltMethodVersion({
    name: 'Thumbnail', request: 'Thumbnail', margin, background: settings.background, shadow: settings.shadow,
    size: thumbnailSize(settings.size ?? { width: EDGE, height: EDGE }),
  });
  const result = await runLocalMethod(small.definition, builtInSample());
  // At this size a check can miss its tolerance by a rounded pixel; the picture is still the one the steps drew.
  const drawn = result.status === 'checks-passed' ? result.candidate : result.draft;
  return drawn ? rgbaPreviewDataUrl(drawn.preview) : null;
}

const cache = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve();

/**
 * A saved look's thumbnail when none was stored with it: the look's canvas, background, margin and shadow, run by the
 * on-device steps on a built-in sample. Reads no photo, sends nothing and stores nothing. One look renders at a time,
 * and the content digest keys the result, so an edited look never shows its earlier version's picture.
 */
export function renderLookThumbnail(version: GeneralImageMethodVersion, parameters: Readonly<Record<string, GeneralImageMethodScalar>> = {}): Promise<string | null> {
  const key = `${version.contentDigest}:${String(parameters.margin ?? '')}`;
  const held = cache.get(key);
  if (held) return held;
  const next = queue.then(() => render(version, parameters)).catch(() => null);
  queue = next;
  cache.set(key, next);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  // A failure is not kept: the next time the look is shown it is tried again.
  void next.then(url => { if (url === null && cache.get(key) === next) cache.delete(key); });
  return next;
}
