/**
 * Work that may take longer than the desk waits for a call, as the cut-outs of a set do on a busy Mac. It goes on beyond the call, which then says that it is
 * not done; cg asks the same once more (cg/rounds.py) and gets what was made in the meantime.
 */
import { pictureDigest } from '../pydesk/deskStore';
import type { NamedAnswer, NamedTool } from '../pydesk/deskToolsPort';

/** The desk waits five minutes. */
const ROUND_MS = 200_000;
export interface Rounds { readonly of: (tool: NamedTool) => NamedTool; readonly close: () => void }

export function inRounds(ms = ROUND_MS): Rounds {
  const ends = new AbortController(), of = (tool: NamedTool): NamedTool => {
    const open = new Map<string, Promise<NamedAnswer>>();
    return (args, pictures) => {
      const call = tool(args, pictures);
      return call && {
        args: call.args,
        sizes: (value) => (value.isOpen === true ? [] : call.sizes(value)),
        make: async (given) => {
          const key = JSON.stringify([call.args, given.map(({ data, height, width }) => pictureDigest(width, height, new Uint8Array(data.buffer, data.byteOffset, data.byteLength)))]);
          // The signal of one call ends with that call.
          const work = open.get(key) ?? call.make(given, ends.signal);
          open.set(key, work);
          let clock: ReturnType<typeof setTimeout> | undefined;
          try {
            const made = await Promise.race([work, new Promise<null>((resolve) => { clock = setTimeout(resolve, ms, null); })]);
            if (made) { open.delete(key); return made; }
            // Nobody listens until it is asked for again.
            work.catch(() => undefined);
            return { value: { isOpen: true }, blocks: [], isPassing: true };
          } catch (error) { open.delete(key); throw error; } finally { clearTimeout(clock); }
        },
      };
    };
  };
  return { of, close: () => { ends.abort(); } };
}
