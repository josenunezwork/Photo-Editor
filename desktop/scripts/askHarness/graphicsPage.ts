/** Runs in the hidden page that `graphicsInElectron.ts` opens: one of the app's own models on the graphics chip. It gets the model once, and then one view after the other. */
import * as lite from '@litertjs/core';

import { findLamaCard, openLamaNet } from '@/lib/fill/bigLamaNet';
import { discInput, isDisc } from '@/lib/segmentation/knownDisc';
import { SALIENT_OBJECT_SIZE as SIZE, salientObjectProbability, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { openStrongCutter } from '@/ui/canvas/segmentation-lazy/strongCutterNet';

import type { ModelAt } from './graphicsAsked';

type Bytes = Uint8Array<ArrayBuffer>;
type Made = Bytes | Uint8ClampedArray<ArrayBuffer>;
/** The files of the model in pieces, then what it is, then one view after the other. */
export type Asked = { readonly of: number; readonly size: number; readonly at: number; readonly piece: Bytes } | { readonly is: ModelAt['is'] } | { readonly view: Bytes };
export type ToPage = Asked & { readonly id: number };
export type FromPage = { readonly id: number; readonly made?: Made; readonly wrong?: string };

const NOT_ON_THIS_CHIP = 'The graphics chip of this Mac does not run it.';
type Look = (input: Float32Array) => Promise<SalientObjectProbability>;
const maskBy = (look: Look) => async (view: Bytes): Promise<Made> => (await look(new Float32Array(view.slice().buffer))).alpha as Bytes;

const OPEN: Readonly<Record<ModelAt['is'], (files: readonly Bytes[]) => Promise<(view: Bytes) => Promise<Made>>>> = {
  fill: async ([model]) => {
    const card = await findLamaCard();
    if (!card) throw new Error(NOT_ON_THIS_CHIP);
    const net = await openLamaNet(card, model!);
    return (view) => net.fill(view);
  },
  strongCutter: async ([runtime, model]) => maskBy(await openStrongCutter(runtime!, model!)),
  usualCutter: async ([runtime, model]) => {
    // Its own script has run already, and it gets its bytes by hand: it looks for no file.
    Object.assign(globalThis, { Module: { wasmBinary: runtime!.slice().buffer, print: () => undefined }, importScripts: () => undefined });
    await lite.loadLiteRt('./');
    if (!lite.isWebGPUSupported()) throw new Error(NOT_ON_THIS_CHIP);
    const net = await lite.loadAndCompile(model!, { accelerator: 'webgpu' }), look: Look = async (input) => {
      const given = new lite.Tensor(input, [1, 3, SIZE, SIZE]), made = await net.run(given);
      try { return salientObjectProbability(await made[0]!.data() as Float32Array); } finally { for (const one of made) one.delete(); given.delete(); }
    };
    if (!isDisc(await look(discInput()))) throw new Error(NOT_ON_THIS_CHIP);
    return maskBy(look);
  },
};

let files: Bytes[] = [], run: ((view: Bytes) => Promise<Made>) | null = null;
async function answer(asked: Asked): Promise<Made | undefined> {
  if ('piece' in asked) { (files[asked.of] ??= new Uint8Array(asked.size)).set(asked.piece, asked.at); return undefined; }
  if ('is' in asked) {
    run = await OPEN[asked.is](files);
    // The model has its own copy by now, and up to 200 MB would wait here for a clean-up that may not come.
    for (const { buffer } of files) (buffer as ArrayBuffer & { transfer: (size: number) => unknown }).transfer(0);
    files = [];
    return undefined;
  }
  if (!run) throw new Error('It is not open.');
  return run(asked.view);
}

window.addEventListener('message', ({ ports: [port] }) => {
  if (!port) return;
  let last: Promise<unknown> = Promise.resolve();
  port.onmessage = ({ data }: MessageEvent<ToPage>) => {
    last = last.then(() => answer(data)).then((made) => ({ id: data.id, ...(made ? { made } : {}) }), (error: unknown) => ({ id: data.id, wrong: String(error) })).then((said: FromPage) => { port.postMessage(said); });
  };
  port.postMessage({ id: 0 } satisfies FromPage);
}, { once: true });
