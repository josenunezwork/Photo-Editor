import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

/** True once nothing holds `target` any more. */
export async function isLetGo(target: WeakRef<object>): Promise<boolean> {
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as () => void;
  for (let turn = 0; turn < 10 && target.deref(); turn += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    collect();
  }
  return !target.deref();
}
