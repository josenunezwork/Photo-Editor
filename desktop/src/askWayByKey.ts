// Ask with the person's own Claude key, inside the `keys` section: that section alone opens the key store, and the key never
// leaves this process except in the header of the question itself.
//
// - `askWay.ask` sends only while the saved choice is the key, or for a wish whose card had the key offered on it (`once`).
// - Every wish has a purse: what its questions can cost at most is set aside before they leave, and nothing is sent past it.
// - A refusal is one word of `KEY_TROUBLES`; nothing the other side wrote crosses IPC.

import { apiAddress, askByKey, inPlaces, isSendableKey, keyDeps, WishPurse, type KeyContent } from '../../scripts/claudeKey/claudeByKey';
import { readAskWay, writeAskWay } from '../../scripts/claudeKey/askWayChoice';
import { askWayText, DESKTOP_MOST_WISH_USD, type DesktopAskWayAnswer, type DesktopAskWayRequest, type DesktopAskWayState } from '../../src/lib/platform/host/desktopBridgeContract';
import { DesktopSectionError, type DesktopSection, type SectionContext } from './ipcRouter';
import { imageExtension } from './pictureKind';
import { keyHint, type KeyStore } from './sections/keys';

const MOST_WISHES = 64;
/** The app people have knows one address and no other. */
const addressEnv = ({ isPackaged }: Pick<SectionContext, 'isPackaged'>, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => (isPackaged ? {} : env);
const MEDIA = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' } as const;

export function askWayHandlers(context: Pick<SectionContext, 'emit' | 'isPackaged' | 'userDataPath'>, store: KeyStore, given: NodeJS.ProcessEnv = process.env, /** Plain letters for each token when money is set aside (claudeByKey.ts). */ letters?: number): { readonly handlers: DesktopSection['handlers']; readonly stop: () => void } {
  const running = new Map<string, AbortController>(), purses = new Map<string, WishPurse>(), /** Their money is not given a second time. */ over = new Set<string>(), env = addressEnv(context, given), folder = context.userDataPath;
  let deps: ReturnType<typeof keyDeps> | null = null;

  const state = async (): Promise<DesktopAskWayState> => {
    const key = await store.get('claude').catch(() => null);
    return { chosen: readAskWay(folder), hasKey: key !== null, hint: key === null ? null : keyHint(key) };
  };
  const purseOf = (wish: string, mostUsd: number): WishPurse => {
    const known = purses.get(wish) ?? new WishPurse(Math.min(mostUsd, DESKTOP_MOST_WISH_USD));
    purses.delete(wish); purses.set(wish, known);
    if (purses.size > MOST_WISHES) { const oldest = purses.keys().next().value!; purses.delete(oldest); over.add(oldest); }
    return known;
  };
  const ask = async ({ effort, images = [], model, mostUsd, once, pieces, prompt, runId, system, timeoutMs, wish }: DesktopAskWayRequest): Promise<DesktopAskWayAnswer> => {
    if (running.has(runId)) throw new DesktopSectionError('exists');
    if (once !== true && readAskWay(folder) !== 'key') return { why: 'not-chosen', usd: 0 };
    const kinds = images.map(imageExtension);
    if (kinds.includes(null)) throw new DesktopSectionError('bad-request');
    if (over.has(wish)) return { why: 'limit', usd: 0 };
    const stop = new AbortController();
    running.set(runId, stop);
    try {
      const key = await store.get('claude').catch(() => null);
      if (key === null) return { why: 'no-key', usd: 0 };
      const content = inPlaces(askWayText(prompt) ?? '', images.map((bytes, at): KeyContent => ({ type: 'image', source: { type: 'base64', media_type: MEDIA[kinds[at]!], data: Buffer.from(bytes).toString('base64') } })));
      const answer = await askByKey(deps ??= keyDeps(env), key, {
        model, system: askWayText(system) ?? '', content, ...(effort ? { effort } : {}), ...(letters === undefined ? {} : { letters }), ...(pieces ? { onPiece: (text: string) => { if (text !== '') context.emit('askWay.wrote', { runId, text }); } } : {}),
      }, purseOf(wish, mostUsd), stop.signal, timeoutMs);
      return answer.is === 'answer' ? { text: answer.text, usd: answer.usd } : { why: answer.why, usd: answer.usd };
    } finally { running.delete(runId); }
  };
  const stop = (): void => { for (const one of running.values()) one.abort(new Error('stopped')); };

  return {
    stop,
    handlers: {
      'askWay.state': state,
      'askWay.choose': ({ way }) => { try { writeAskWay(folder, way); } catch { throw new DesktopSectionError('failed'); } return state(); },
      'askWay.saveKey': async ({ value }) => { if (!isSendableKey(value)) throw new DesktopSectionError('bad-request'); await store.set('claude', value); return state(); },
      'askWay.forgetKey': async () => { await store.forget('claude'); return state(); },
      'askWay.ask': ask,
      'askWay.cancel': ({ runId }) => { running.get(runId)?.abort(new Error('stopped')); return null; },
    },
  };
}
/** The free list of models: it says whether the key is good. */
export const claudeTestUrl = (context: Pick<SectionContext, 'isPackaged'>, env: NodeJS.ProcessEnv = process.env): string => `${apiAddress(addressEnv(context, env))}/v1/models?limit=1`;
