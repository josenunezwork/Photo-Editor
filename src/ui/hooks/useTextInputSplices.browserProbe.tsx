import { createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { useTextInputSplices } from './useTextInputSplices';

interface NativeInputProbeRecord {
  readonly inputType: string;
  readonly isComposing: boolean;
  readonly splice: { readonly start: number; readonly end: number; readonly insert: string };
}

export function mountNativeTextInputProbe(root: Element): NativeInputProbeRecord[] {
  const records: NativeInputProbeRecord[] = [];
  const Probe = () => {
    const [value, setValue] = useState('abcd');
    const { ref } = useTextInputSplices({
      value,
      onMutation: (mutation) => {
        records.push({ inputType: mutation.inputType, isComposing: mutation.isComposing, splice: mutation.splice });
        setValue(mutation.afterValue);
        return { ok: true };
      },
    });
    return createElement('textarea', { 'aria-label': 'native splice probe', onChange: () => undefined, ref, value });
  };
  createRoot(root).render(createElement(Probe));
  return records;
}
