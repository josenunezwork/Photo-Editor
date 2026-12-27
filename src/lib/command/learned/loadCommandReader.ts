import fileUrl from './commandReader.bin?url';
import { openCommandReader } from './commandReader';
import { setCommandReader } from './learnedCommands';

let loading: Promise<boolean> | null = null;

/** Fetches the learned weights once, when Ask opens. False when they cannot be read: Ask then knows the words of its tables, and the next opening tries again. */
export function loadCommandReader(): Promise<boolean> {
  loading ??= (async () => {
    try {
      const answer = await fetch(fileUrl);
      if (!answer.ok) throw new Error(`The command reader file answered ${answer.status}.`);
      setCommandReader(openCommandReader(await answer.arrayBuffer()));
      return true;
    } catch {
      loading = null;
      return false;
    }
  })();
  return loading;
}
