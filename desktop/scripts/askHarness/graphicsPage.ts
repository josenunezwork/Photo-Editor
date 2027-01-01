/** Runs in the hidden page that `graphicsInElectron.ts` opens: the app's own large fill model on the graphics chip. It gets the model once, and then one view after the other. */
import { findLamaCard, openLamaNet, type LamaNet } from '@/lib/fill/bigLamaNet';

export type ToPage = { readonly id: number; readonly model: Uint8Array<ArrayBuffer> } | { readonly id: number; readonly view: Uint8Array<ArrayBuffer> };
export type FromPage = { readonly id: number; readonly made?: Uint8ClampedArray<ArrayBuffer>; readonly wrong?: string };

let net: LamaNet | null = null;
async function answer(asked: ToPage): Promise<Uint8ClampedArray<ArrayBuffer> | undefined> {
  if ('model' in asked) {
    const card = await findLamaCard();
    if (!card) throw new Error('The graphics chip of this Mac does not run it.');
    net = await openLamaNet(card, asked.model);
    return undefined;
  }
  if (!net) throw new Error('It is not open.');
  return net.fill(asked.view);
}

window.addEventListener('message', ({ ports: [port] }) => {
  if (!port) return;
  let last: Promise<unknown> = Promise.resolve();
  port.onmessage = ({ data }: MessageEvent<ToPage>) => {
    last = last.then(() => answer(data)).then((made) => ({ id: data.id, ...(made ? { made } : {}) }), (error: unknown) => ({ id: data.id, wrong: String(error) })).then((said: FromPage) => { port.postMessage(said); });
  };
  port.postMessage({ id: 0 } satisfies FromPage);
}, { once: true });
