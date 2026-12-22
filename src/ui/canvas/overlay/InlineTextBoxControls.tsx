import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';

import type { TextDraftLayout } from '@/lib/text/textDraft';
import { inlineTextBoxCopy } from '@/ui/canvas/textEditCopy';

import { useInlineTextInput } from './InlineTextInput';

export function InlineTextBoxControls({ host, overflow, fitHeight, onChange }: {
  host?: RefObject<HTMLElement | null>;
  overflow: boolean;
  fitHeight: number;
  onChange: (patch: TextDraftLayout) => void;
}) {
  const { inputRef } = useInlineTextInput();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  // Not a layout effect: the strip that holds the host comes after the editor in the tree, so its ref is still empty
  // while this commit's layout effects run. Only the first edit, whose editor loads later, would find it.
  useEffect(() => { setTarget(host?.current ?? null); }, [host]);
  if (!target) return null;
  return createPortal(<span className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[11px]" onPointerDown={event => event.stopPropagation()}>
    {overflow ? <span className="text-warn" role="status">{inlineTextBoxCopy.overflow}</span> : null}
    <button className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 items-center whitespace-nowrap rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
      onClick={() => { onChange({ boxHeight: fitHeight }); inputRef.current?.focus({ preventScroll: true }); }} type="button">{inlineTextBoxCopy.fit}</button>
  </span>, target);
}
