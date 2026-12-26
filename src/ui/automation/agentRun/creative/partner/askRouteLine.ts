import type { DirectPictureShare } from '@/lib/automation/generalImage/directPicture';
import { ASK_ROUTE_LINE_COPY } from '@/ui/automation/agentRun/creative/partner/askRouteLineCopy';

export interface AskRouteLineInput {
  /** The composer holds words. An empty composer says nothing. */
  readonly hasWords: boolean;
  /** Where Send goes for these words: Ask serves them here, the engine does, or it is not known (engine not ready). */
  readonly route: 'device' | 'engine' | null;
  /** Typical minutes from the engine's own timing history, or null when there is none. */
  readonly minutes: number | null;
  /** The engine setup's per-request image cap in micros when paid images are on, else null. */
  readonly imageCapMicros: number | null;
  /** The approved image service's display name, or null when it has none. */
  readonly imageService: string | null;
  /** That service is the person's own Antigravity, so the cap is no price for it. */
  readonly agyPlan?: boolean;
  /** The press opens the card for one picture, or first keeps the picture or the draft that waits. */
  readonly onePicture?: 'card' | 'keeps' | 'keeps-draft' | null;
}

/** One short line saying where a request runs, how long it takes and what it can cost, or null when there is nothing to say. */
export function askRouteLine(input: AskRouteLineInput): string | null {
  if (input.hasWords && input.onePicture) return input.onePicture === 'card' ? ASK_ROUTE_LINE_COPY.onePicture : ASK_ROUTE_LINE_COPY.keepsFirst(input.onePicture === 'keeps' ? 'picture' : 'draft');
  if (!input.hasWords || input.route === null) return null;
  if (input.route === 'device') return ASK_ROUTE_LINE_COPY.onDevice;
  const cap = input.imageCapMicros;
  return ASK_ROUTE_LINE_COPY.engine(input.minutes) + (cap !== null && Number.isFinite(cap) && cap > 0 ? input.agyPlan ? ASK_ROUTE_LINE_COPY.agyPlan : ASK_ROUTE_LINE_COPY.upTo(cap, input.imageService) : '');
}

/**
 * The line under a turn already sent, read from what that turn actually used: 'device' only for a request Ask itself
 * ran here with no provider route; 'engine' with the engine run's own image allowance (0 is off). An unknown allowance or
 * any other turn says nothing, so the line never claims a route or a spend the turn did not have.
 */
export function askTurnRouteLine(turn: Readonly<{ route: 'device' } | { route: 'engine'; imageAllowanceMicros: number | null; agyPlan?: boolean; onePicture?: DirectPictureShare }> | null): string | null {
  if (turn === null) return null;
  if (turn.route === 'engine' && turn.onePicture) return ASK_ROUTE_LINE_COPY.turnOnePicture[turn.onePicture];
  if (turn.route === 'device') return ASK_ROUTE_LINE_COPY.turnOnDevice;
  const cap = turn.imageAllowanceMicros;
  if (cap === null || !Number.isFinite(cap)) return null;
  if (cap > 0 && turn.agyPlan) return ASK_ROUTE_LINE_COPY.turnEngineAgyPlan;
  return ASK_ROUTE_LINE_COPY.turnEngine(cap > 0 ? cap : null);
}
