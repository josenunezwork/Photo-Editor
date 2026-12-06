import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { ProjectMethodInspectorViewport, type InspectorMode, type InspectorSide } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY as COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_SAMPLE_INSPECTOR_COPY as SAMPLE_COPY } from './projectMethodSampleInspectorCopy';
import { BUTTON } from './projectMethodsStyles';

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/**
 * True only when the sample already holds its result at full output size. A deferred review draft or a
 * smaller preview is not native, so it is never offered at 100%. This is a buffer-shape check, not a method check.
 */
export function hasNativeSamplePixels(candidate: LocalMethodCandidate | null | undefined): candidate is LocalMethodCandidate {
  if (!candidate || candidate.deferredRaster) return false;
  const { width, height, preview, source } = candidate;
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && preview.width === width && preview.height === height && preview.rgba.length === width * height * 4
    && source.width > 0 && source.height > 0 && source.rgba.length === source.width * source.height * 4;
}

/**
 * Read-only full-frame view of one sample result the sample card already holds. It loads nothing and offers
 * no decision: Escape or Back returns to the sample, where Accept and Reject stay.
 */
export function ProjectMethodSampleInspector({ title, candidate, onClose, returnFocus }: {
  readonly title: string;
  readonly candidate: LocalMethodCandidate;
  readonly onClose: () => void;
  readonly returnFocus: () => HTMLElement | null;
}) {
  const [mode, setMode] = useState<InspectorMode>('actual');
  const [side, setSide] = useState<InspectorSide>('after');
  const native = hasNativeSamplePixels(candidate);
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
      <Dialog.Content aria-describedby="method-sample-inspector-help" className="fixed inset-4 z-50 flex min-h-0 flex-col gap-3 rounded-lg border border-border bg-panel p-4 text-primary shadow-2xl"
        data-project-method-sample-inspector="true"
        onCloseAutoFocus={event => { event.preventDefault(); returnFocus()?.focus({ preventScroll: true }); }}
        // Escape closes this view only; the method dialog behind it stays open on the sample.
        onEscapeKeyDown={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
        onKeyDown={event => {
          const key = event.key.toLowerCase();
          if (key !== 'f' && key !== 'b') return;
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing
            || !(event.target instanceof Element) || event.target.closest(EDITABLE)) return;
          if (!native) return;
          event.preventDefault();
          event.stopPropagation();
          if (key === 'f') setMode(current => current === 'fit' ? 'actual' : 'fit');
          else setSide(current => current === 'before' ? 'after' : 'before');
        }}>
        <div className="flex flex-wrap items-center gap-2">
          <Dialog.Title className="mr-auto min-w-0 truncate text-base font-semibold">{COPY.title(title)}</Dialog.Title>
          <button className={BUTTON} onClick={onClose} type="button">{SAMPLE_COPY.close}</button>
        </div>
        <Dialog.Description className="text-xs text-secondary" id="method-sample-inspector-help">{SAMPLE_COPY.help}</Dialog.Description>
        {native
          ? <ProjectMethodInspectorViewport candidate={candidate} mode={mode} side={side} onMode={setMode} onSide={setSide} />
          : <p role="status">{SAMPLE_COPY.draftOnly}</p>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
