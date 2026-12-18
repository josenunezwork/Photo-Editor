import type { LookRequestRouteResult } from '@/ui/projects/catalogue-flow/lookRequestRoute';

/**
 * The look on a project's page, as project Ask reaches it. The page that shows the suggested look registers one; Ask
 * holds no look of its own. Words go through `lookRequestRoute` on the page's side, so Ask's chunk never loads the
 * look's word reader.
 */
export interface AskProjectLookPort {
  readonly projectId: string;
  /** `lookRequestRoute` against the look on the page; null while the look cannot change (saving, or not tried yet). */
  readonly route: (words: string) => LookRequestRouteResult | null;
  /** Re-tries the samples with the revised look, as the page's own chips do. False when the page could not take it. */
  readonly revise: (revision: Extract<LookRequestRouteResult, { kind: 'revise' }>) => boolean;
  /** The look in plain words (`plainLookSummary`: "White · Square · Roomy framing"), for the row pinned above a project photo. */
  readonly summary?: () => string | null;
}

let current: AskProjectLookPort | null = null;

/** Registers the page's look for project Ask; the returned function withdraws it (only if it is still the one held). */
export function provideAskProjectLook(port: AskProjectLookPort): () => void {
  current = port;
  return () => { if (current === port) current = null; };
}

/** The look on this project's page, or null when no page has one up. */
export function askProjectLookPort(projectId: string | null | undefined): AskProjectLookPort | null {
  return projectId && current?.projectId === projectId ? current : null;
}
