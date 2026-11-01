/** File publication is serial while finite image computations remain independent. */
export function createGeneralImageDeliveryQueue() {
  let tail = Promise.resolve();
  return async (work: () => Promise<boolean>, isCurrent: () => boolean): Promise<boolean> => {
    const previous = tail; let release!: () => void;
    tail = new Promise<void>(resolve => { release = resolve; });
    try { await previous; if (!isCurrent()) return false; const result = await work(); return isCurrent() && result; }
    catch { return false; }
    finally { release(); }
  };
}
