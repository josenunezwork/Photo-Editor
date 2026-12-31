/** Ask's questions with the person's own Claude key. The key stays in the Mac app's shell (desktop/src/askWayByKey.ts); this side names the wish and the most it may cost. */
import { NoAnswer, NotSent, type ChainPorts, type Pixels } from '@/lib/automation/askChain/types';
import type { DesktopCliSourceV1 } from '@/lib/automation/provider/desktopCliProviderTurn';
import type { PlatformAiSection, PlatformAskWaySection } from '@/lib/platform/host/platformHost';

import { KEY_TROUBLE_COPY, type KeyTrouble } from './askWay';

const writer = { id: 'claude-key', kind: 'cli', label: 'Claude (your API key)', billing: 'own-account', availability: 'offered' } as const satisfies DesktopCliSourceV1;
export const KEY_WRITER: DesktopCliSourceV1 = Object.freeze({ ...writer });
/** For one turn after the plan was used up, once the person took the key at its price: the choice in Accounts stays as it is. */
export const KEY_WRITER_ONCE: DesktopCliSourceV1 = Object.freeze({ ...writer });
export const isByKey = ({ id }: Pick<DesktopCliSourceV1, 'id'>): boolean => id === writer.id;
/** Questions at once with a key; the shell sends fewer when Claude says that there are too many. */
export const KEY_ASKS = 12;

/** All questions of one press: one purse. */
export interface KeyPurse { readonly wish: string; readonly mostUsd: number; readonly once: boolean; readonly onSpent: (usd: number) => void }

/** The model's own account of a refusal, for the person. */
export class KeyRefusal extends Error { constructor(readonly why: KeyTrouble) { super(KEY_TROUBLE_COPY[why]); this.name = 'KeyRefusal'; } }

/** One answer failed, and the next question may well have one. */
export const isOnlyThisAnswer = (error: Error): boolean => 'why' in error && ['busy', 'failed', 'timeout', 'too-long'].includes(error.why as KeyTrouble);

const shared = ({ mostUsd, once, wish }: KeyPurse) => ({ wish, mostUsd, ...(once ? { once: true as const } : {}) });

/** The key in the place of a connected command. `refused` hears why there is no answer. */
export function keyInsteadOfCommand(shell: PlatformAskWaySection, purse: KeyPurse, model: string, refused: (why: KeyTrouble) => void): PlatformAiSection {
  return {
    list: () => Promise.resolve({ ok: true, value: { clis: [], local: [] } }),
    cancel: (one) => shell.cancel(one),
    onWrote: (listener) => shell.onWrote(listener),
    async run({ effort, images, pieces, prompt, runId, system = '', timeoutMs }) {
      const reply = await shell.ask({ ...shared(purse), runId, model: model as never, system, prompt, timeoutMs, ...(effort ? { effort } : {}), ...(images ? { images } : {}), ...(pieces ? { pieces } : {}) });
      if (!reply.ok) return reply;
      if (reply.value.usd > 0) purse.onSpent(reply.value.usd);
      if ('text' in reply.value) return { ok: true, value: { text: reply.value.text } };
      refused(reply.value.why);
      return { ok: false, code: 'failed' };
    },
  };
}

const MODELS = { small: 'claude-haiku-5-5', large: 'claude-sonnet-5-6' } as const, LOOK_MS = 240_000;
const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
const viewOf = ({ data }: Pixels): Uint8Array<ArrayBuffer> => new Uint8Array(data.buffer, data.byteOffset, data.length);

/** The small looks, straight from the shell: the engine is not needed for them. */
export const looksByKey = (shell: PlatformAskWaySection, purse: KeyPurse): ChainPorts['ask'] => async ({ for: what, isLook, model, page, pictures, words }, signal) => {
  signal.throwIfAborted();
  // Nobody could say what it costs (askWay.ts).
  if (model === 'lead') throw Object.assign(new NoAnswer('This model is not asked with an API key.'), { usd: 0 });
  const { encodePixelsToBlob } = await import('@/lib/export/exportFormats'), from = Date.now(), runId = newId();
  // Side by side: one after the other, six close-ups kept a look waiting for five seconds on a busy Mac.
  const images = await Promise.all(pictures.map(async (one) => new Uint8Array(await (await encodePixelsToBlob({ width: one.width, height: one.height, data: viewOf(one) }, { format: 'jpeg', quality: 0.9 }, false, signal)).arrayBuffer())));
  signal.throwIfAborted();
  const cancel = (): void => { void shell.cancel({ runId }).catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const reply = await shell.ask({ ...shared(purse), runId, model: MODELS[model], effort: what === 'desk' && !isLook ? 'medium' : 'low', system: page, prompt: words, timeoutMs: LOOK_MS, ...(images.length ? { images } : {}) }), usd = reply.ok ? reply.value.usd : 0;
    if (usd > 0) purse.onSpent(usd);
    signal.throwIfAborted();
    if (!reply.ok) throw new NoAnswer(KEY_TROUBLE_COPY.failed);
    if ('text' in reply.value) return { text: reply.value.text, usd, ms: Date.now() - from };
    const say = KEY_TROUBLE_COPY[reply.value.why];
    // As the engine marks it (chainClient.ts): an answer that broke off may come the next time, and one that was cut is told so.
    throw Object.assign(reply.value.why === 'busy' ? new NotSent(say) : new NoAnswer(say), { usd, why: reply.value.why, ...(['failed', 'timeout'].includes(reply.value.why) ? { isPassing: true } : reply.value.why === 'too-long' ? { isCut: true } : {}) });
  } finally { signal.removeEventListener('abort', cancel); }
};
