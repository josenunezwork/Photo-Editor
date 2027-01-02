/** One of several processes that cut out the photos of a set side by side, each with a model of its own; started by knowAside.ts. It ends with the runner. */
import { boxOf, cut, printOf } from '@/lib/automation/askChain/picture';
import { knowCut } from '@/lib/automation/askSet/knowCut';
import type { SamCall } from '@/lib/automation/askSet/knowCutCalls';
import { withoutBits } from '@/lib/automation/askSet/photoFacts';
import { plainTry } from '@/lib/automation/askSet/plainCut';
import type { CutHands } from '@/lib/automation/askSet/productCut';
import { cutOut, partsAhead } from '@/lib/automation/cutTool/cutOut';

import { readSetPhoto, type FromChild, type ToChild } from './knowChildWire';
import type { ModelMask } from './keptMasks';
import { cutterIn, type OnChip } from './setCuts';

const masksFolder = process.argv.at(-1)!, tell = (said: FromChild): void => { process.send!(said); };
/** SAM and GPU cut-outs are held once, by the runner: every child asks it there. */
const open = new Map<number, { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }>();
const openChip = new Map<number, { readonly resolve: (mask: ModelMask) => void; readonly reject: (error: Error) => void }>();
let calls = 0, chipCalls = 0, activeAbort: AbortController | null = null, turnChipFailed = false;
const back = (what: SamCall) => (...given: readonly unknown[]): Promise<unknown> => new Promise((resolve, reject) => { open.set(calls += 1, { resolve, reject }); tell({ call: calls, what, given: given.slice(0, -1) }); });
const chipBack: OnChip = (photo) => new Promise((resolve, reject) => {
  const chipCall = chipCalls += 1;
  openChip.set(chipCall, { resolve, reject });
  tell({ chipCall, photo });
});
let cutter: ReturnType<typeof cutterIn> | null = null, hasChipMode: boolean | null = null;
process.on('disconnect', () => { cutter?.close(); process.exit(0); });
process.on('message', (said: ToChild) => {
  if ('abort' in said) { activeAbort?.abort(); return; }
  if ('answers' in said) {
    const waiting = open.get(said.answers);
    open.delete(said.answers);
    if (waiting) {
      if (said.aborted) { activeAbort?.abort(); waiting.reject(new Error('Aborted')); }
      else waiting.resolve(said.value);
    }
    return;
  }
  if ('chipAnswers' in said) {
    const waiting = openChip.get(said.chipAnswers);
    openChip.delete(said.chipAnswers);
    if (waiting) {
      if (said.aborted) { activeAbort?.abort(); waiting.reject(new Error('Aborted')); }
      else if (said.mask) waiting.resolve(said.mask);
      else { turnChipFailed = true; hasChipMode = false; waiting.reject(new Error(said.error ?? 'The cut-out model on the chip did not answer.')); }
    }
    return;
  }
  const { ask, hasChip = false, hasSam, path } = said;
  if (!cutter || hasChipMode !== hasChip) {
    cutter?.close();
    cutter = cutterIn(masksFolder, hasChip ? chipBack : undefined);
    hasChipMode = hasChip;
  }
  let by = 'the photo itself';
  const ownCutter = cutter, photo = readSetPhoto(path), turnAbort = new AbortController();
  activeAbort = turnAbort;
  turnChipFailed = false;
  let warmed = false;
  const hands: CutHands = {
    cover: async (picture, key, signal) => {
      const mask = await ownCutter.cover(picture, key, signal);
      // Warm both finder crops while the GPU cut-out model is already resident so a doubtful photo never evicts SAM later.
      if (hasChip && !turnChipFailed && hasSam && !warmed && picture.width === photo.width && picture.height === photo.height) {
        warmed = true;
        const box = ask.how.box ?? boxOf(withoutBits(mask, photo.width).cover, photo.width, 128);
        if (box) {
          for (const area of partsAhead(box, photo)) {
            const part = cut(photo, area);
            const partKey = `${ask.print}-${printOf(new Uint8Array(part.data.buffer, part.data.byteOffset, part.data.byteLength))}`;
            await ownCutter.cover(part, partKey, signal);
          }
        }
      }
      return mask;
    },
    plain: (...all) => Promise.resolve(plainTry(...all)),
    cut: async (how, signal) => { const one = await cutOut(how, signal); by = one.ok ? `${one.report.by} (${one.use})` : 'nobody'; return one; },
    ...(hasSam ? { sam: { byName: back('byName'), inBox: back('inBox') } as unknown as NonNullable<CutHands['sam']> } : {}),
  };
  void knowCut(photo, ask, hands, turnAbort.signal).then(
    (kept) => { if (activeAbort === turnAbort) activeAbort = null; tell({ kept, by }); },
    (error: unknown) => { if (activeAbort === turnAbort) activeAbort = null; tell({ why: String(error) }); },
  );
});
tell({ open: true });
