import { useEffect, useRef, useState } from 'react';

import { useProjectChanges } from '@/state/projectUndoStack';
import { BUTTON_PRIMARY } from '@/ui/primitives/buttonStyles';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

/** Where a kept set went. It leaves by itself when that Keep is taken back, whole or in part: its words would not be true any more. */
export function WentLine({ className, onClose, projectId, words }: { readonly className: string; readonly onClose: () => void; /** Empty: it lies in no project. */ readonly projectId: string; readonly words: string }) {
  const steps = useProjectChanges(projectId), [own] = useState(() => steps[0] ?? null), close = useRef(onClose), isTakenBack = own !== null && !steps.includes(own);
  useEffect(() => { close.current = onClose; });
  useEffect(() => { if (isTakenBack) close.current(); }, [isTakenBack]);
  return <div className="flex items-center gap-2"><p className={`${className} flex-1`} role="status">{words}</p><button className={BUTTON_PRIMARY} data-ask-face-first="true" onClick={onClose} type="button">{COPY.okay}</button></div>;
}
