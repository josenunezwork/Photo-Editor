/** One of several processes that cut out the photos of a set side by side, each with a model of its own; started by knowAside.ts. It ends with the runner. */
import { cutOut } from '@/lib/automation/cutTool/cutOut';
import { knowCut } from '@/lib/automation/askSet/knowCut';
import type { SamCall } from '@/lib/automation/askSet/knowCutCalls';
import { plainTry } from '@/lib/automation/askSet/plainCut';
import type { CutHands } from '@/lib/automation/askSet/productCut';

import { readSetPhoto, type FromChild, type ToChild } from './knowAside';
import { cutterIn } from './setCuts';

const cutter = cutterIn(process.argv.at(-1)!), never = new AbortController().signal, tell = (said: FromChild): void => { process.send!(said); };
/** SAM is held once, by the runner: every child asks it there. */
const open = new Map<number, (value: unknown) => void>();
let calls = 0;
const back = (what: SamCall) => (...given: readonly unknown[]): Promise<unknown> => new Promise((resolve) => { open.set(calls += 1, resolve); tell({ call: calls, what, given: given.slice(0, -1) }); });
process.on('disconnect', () => { cutter.close(); process.exit(0); });
process.on('message', (said: ToChild) => {
  if ('answers' in said) { open.get(said.answers)?.(said.value); open.delete(said.answers); return; }
  const { ask, hasSam, path } = said;
  let by = 'the photo itself';
  const hands: CutHands = {
    cover: (picture, key) => cutter.cover(picture, key),
    plain: (...all) => Promise.resolve(plainTry(...all)),
    cut: async (how, signal) => { const one = await cutOut(how, signal); by = one.ok ? `${one.report.by} (${one.use})` : 'nobody'; return one; },
    ...(hasSam ? { sam: { byName: back('byName'), inBox: back('inBox') } as unknown as NonNullable<CutHands['sam']> } : {}),
  };
  void knowCut(readSetPhoto(path), ask, hands, never).then((kept) => { tell({ kept, by }); }, (error: unknown) => { tell({ why: String(error) }); });
});
tell({ open: true });
