import type { LookRequestRouteResult, LookRevision } from '@/ui/projects/catalogue-flow/lookRequestRoute';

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
  readonly revise: (revision: LookRevision) => boolean;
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

/**
 * Whether project Ask's words revise the look on this project's page: the side-effect-free half of Ask's revise step.
 * Send calls it and then `port.revise`; the send button reads it alone, so it never names a route the press skips.
 */
export function askProjectLookRevision(projectId: string | null | undefined, words: string):
  Readonly<{ port: AskProjectLookPort; revision: LookRevision }> | null {
  const port = askProjectLookPort(projectId);
  const route = port?.route(words) ?? null;
  return port && route?.kind === 'revise' ? { port, revision: route } : null;
}

/** The words that wait for a second press, with their project. */
let waiting: string | null = null;

/**
 * What Send does with words for the look. Words it follows only in part are Ask's, all of them, wherever Ask can take
 * them (`askTakes`): null then. Where nobody can, the first press changes nothing and `waits` says what was not
 * followed; the same words sent again do the rest.
 */
export function askProjectLookTurn(projectId: string | null | undefined, words: string, askTakes: () => boolean):
  Readonly<{ port: AskProjectLookPort; revision: LookRevision }> | Readonly<{ waits: string }> | null {
  const port = askProjectLookPort(projectId), route = port?.route(words) ?? null, key = `${projectId}\n${words.trim()}`, isAgain = waiting === key;
  waiting = null;
  if (!port || !route) return null;
  if (route.kind === 'revise') return { port, revision: route };
  if (!route.half || askTakes()) return null;
  if (isAgain) return { port, revision: route.half.rest };
  waiting = key;
  return { waits: route.half.line };
}
