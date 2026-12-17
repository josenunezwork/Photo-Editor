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
}

/** One short line saying where a request runs, how long it takes and what it can cost, or null when there is nothing to say. */
export function askRouteLine(input: AskRouteLineInput): string | null {
  if (!input.hasWords || input.route === null) return null;
  if (input.route === 'device') return ASK_ROUTE_LINE_COPY.onDevice;
  const cap = input.imageCapMicros;
  return ASK_ROUTE_LINE_COPY.engine(input.minutes) + (cap !== null && Number.isFinite(cap) && cap > 0 ? ASK_ROUTE_LINE_COPY.upTo(cap) : '');
}
