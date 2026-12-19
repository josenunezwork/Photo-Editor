import { useLayoutEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { TextDraftLayout } from '@/lib/text/textDraft';
import { inlineTextBoxCopy } from '@/ui/canvas/textEditCopy';

export function InlineTextBoxControls({ host, overflow, fitHeight, onChange }: {
  host?: RefObject<HTMLElement | null>;
  overflow: boolean;
  fitHeight: number;
  onChange: (patch: TextDraftLayout) => void;
}) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setTarget(host?.current ?? null); }, [host]);
  if (!target) return null;
  return createPortal(<span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[10px]" onPointerDown={event => event.stopPropagation()}>
    {overflow ? <span className="text-warn" role="status">{inlineTextBoxCopy.overflow}</span> : null}
    <button className="btn btn-quiet focus-ring mo-press h-6 whitespace-nowrap rounded border border-transparent bg-button-fill px-2 font-medium text-primary hover:bg-button-fill-hover"
      onClick={() => onChange({ boxHeight: fitHeight })} type="button">{inlineTextBoxCopy.fit}</button>
  </span>, target);
}
