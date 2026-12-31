/** Cuts a thing out away from the window: a large photo is seconds of arithmetic. Page side: `cutOutAside.ts`. */
import { cutOut, type FindThing } from './cutOut';
import type { CutStart } from './cutOutCalls';
import { back, findHere, onStart } from './fromPage';

const never = new AbortController().signal;
onStart(({ ask, has }: CutStart) => {
  const hands = { find: findHere(has) as FindThing, ...(has.includes('byName') ? { sam: { byName: back('byName'), inBox: back('inBox') } } : {}), ...(has.includes('eye') ? { eye: back('eye') } : {}), ...(has.includes('exact') ? { exact: back('exact') } : {}) } as Pick<Parameters<typeof cutOut>[0], 'find' | 'sam' | 'eye' | 'exact'>;
  return cutOut({ ...ask, ...hands }, never);
}, (done) => (done.ok ? [done.pixels.data.buffer] : []));
