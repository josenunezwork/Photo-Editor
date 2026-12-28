/**
 * Runs in a window that was open while another one erased the workspace. Until it is reloaded, nothing here may write
 * an erased store back, so opening one or writing a key fails as it does in a browser without storage: a run stops,
 * autosave says the open photo is no longer protected, and a brand kit or preset says it was not saved. The photo itself, its undo records and saving it to a project keep working.
 */
import { localStoreNamed } from './localStores';

/** The live window's own pixels, needed for what is on its screen. Erase leaves and reports them. */
const NEEDED_HERE: readonly string[] = ['gimpshop-resource-pages-', 'gimpshop-undo-spill'];

const refusal = () => new DOMException('This workspace was erased in another tab. Reload to start again.', 'InvalidStateError');

let stopped = false;

export function stopStoringWork(): void {
  if (stopped) return;
  stopped = true;
  const open = indexedDB.open.bind(indexedDB);
  Object.defineProperty(indexedDB, 'open', { configurable: true, value: (name: string, version?: number) => {
    const store = localStoreNamed('indexeddb', name);
    if (store && !store.kept && !NEEDED_HERE.includes(store.name)) throw refusal();
    return version === undefined ? open(name) : open(name, version);
  } });
  const { setItem } = Storage.prototype;
  Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    if (localStoreNamed('key', key)) throw refusal();
    setItem.call(this, key, value);
  };
  window.dispatchEvent(new CustomEvent('gimpshop:workspace-erase', { detail: 'elsewhere' }));
}
