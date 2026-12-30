/** One of several processes that cut out the photos of a set side by side, each with a model of its own; started by knowAside.ts. It ends with the runner. */
import { knowCut, type KnowAsk } from '@/lib/automation/askSet/knowCut';

import { readSetPhoto } from './knowAside';
import { cutterIn } from './setCuts';

const cutter = cutterIn(process.argv.at(-1)!), never = new AbortController().signal;
process.on('disconnect', () => { cutter.close(); process.exit(0); });
process.on('message', ({ ask, path }: { readonly ask: KnowAsk; readonly path: string }) => {
  void knowCut(readSetPhoto(path), ask, { cover: (picture, key) => cutter.cover(picture, key) }, never).then((kept) => process.send!({ kept }), (error: unknown) => process.send!({ why: String(error) }));
});
process.send!({ open: true });
