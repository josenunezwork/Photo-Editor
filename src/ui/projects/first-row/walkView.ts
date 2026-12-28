import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ProjectMethodInspection } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { areaAverageRgba } from '@/lib/selection/areaAverage';

type Pixels = Pick<LocalMethodCandidate['preview'], 'width' | 'height' | 'rgba'>;

/**
 * What a person looks at when they judge a result: the result at its own size, and the photo beside it no finer than
 * the result shows it. The full result of a 24 MP photo holds about 256 MB of planes that only Keep needs. Without
 * them the photos after and before the one on screen can be ready too. Keep never takes a view; it makes the result again.
 */
export interface WalkView {
  readonly width: number;
  readonly height: number;
  readonly source: Pixels;
  readonly preview: Pixels;
  readonly transform: { readonly scale: number; readonly translateX: number; readonly translateY: number };
}

/** The photo's own copy has at most this many pixels, so that three results of 24 MP fit in what one took before. */
const MOST_BEFORE_PIXELS = 7_500_000;

/** The most bytes one view holds. */
export const walkViewBytes = (resultPixels: number): number => 4 * (resultPixels + MOST_BEFORE_PIXELS);

export function walkView({ width, height, source, preview, transform }: Pick<LocalMethodCandidate, keyof WalkView>): WalkView {
  const share = Math.min(1, transform.scale, Math.sqrt(MOST_BEFORE_PIXELS / (source.width * source.height)));
  const size = { width: Math.max(1, Math.floor(source.width * share)), height: Math.max(1, Math.floor(source.height * share)) };
  return { width, height, preview: { width: preview.width, height: preview.height, rgba: preview.rgba },
    source: { ...size, rgba: areaAverageRgba(source, size) },
    transform: { scale: transform.scale * source.width / size.width, translateX: transform.translateX, translateY: transform.translateY } };
}

export interface WalkViewRequest { readonly jobId: string; readonly ordinal: number }

/** `result` is null when the result cannot be made or read. */
export interface WalkViewReply {
  readonly ordinal: number;
  readonly payloadDigest: string;
  readonly result: { readonly kind: 'full'; readonly record: { readonly candidate: WalkView } }
    | Extract<ProjectMethodInspection['result'], { kind: 'needs-check' }> | null;
}
