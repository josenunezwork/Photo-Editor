import { focusUnlessTyping } from '@/lib/shell/automaticFocus';
import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ASK_REFERENCE_ATTACHMENT_COPY, attachAskReferenceFile } from './askReferenceAttachmentState';
import { ASK_REFERENCE_DROP_COPY as COPY } from './askReferenceDropCopy';

const CANVAS_AREA_ID = 'canvas-workspace';
/** How long a refused drop's line stays before it clears by itself. */
export const ASK_REFERENCE_REFUSAL_MS = 4000;

/**
 * Whether a drag carries an image file. While dragging, browsers expose each item's kind and type but not the file,
 * so this reads only those; a drag of text, a link or another kind of file lights nothing.
 */
export function dragCarriesImage(transfer: Pick<DataTransfer, 'items'> | null | undefined): boolean {
  return Array.from(transfer?.items ?? []).some(item => item.kind === 'file' && item.type.startsWith('image/'));
}

/** The first image file of a drop, from its files or, where a browser lists only items, from those. */
export function droppedImageFile(transfer: Pick<DataTransfer, 'files' | 'items'> | null | undefined): File | null {
  for (const file of Array.from(transfer?.files ?? [])) if (file.type.startsWith('image/')) return file;
  for (const item of Array.from(transfer?.items ?? [])) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (file) return file;
  }
  return null;
}

function contains(host: Element | null, target: EventTarget | null): boolean {
  return host !== null && target instanceof Node && host.contains(target);
}

export interface AskReferenceDropProps {
  /** The photo an image is shown to Ask for; null makes both drop targets inert (a project, no photo). */
  readonly documentId: string | null;
  readonly children?: ReactNode;
  /** Classes for the wrapper, which must stay a positioned box: the overlay fills it. */
  readonly className?: string;
}

/**
 * Makes the whole Ask panel a drop target for an image, and, while it is mounted, splits the photo under a dragged
 * image into "Open as a photo" and "Add to Ask". Either way adding to Ask only attaches the file to the composer (read
 * on the device, never uploaded); the person's own Send, under the existing consent, decides whether it leaves.
 *
 * Enter and leave are counted by window capture listeners, because the composer stops its own drag events from
 * bubbling and the photo halves are portalled into the canvas, outside this element. Entering a target cancels the
 * event so the canvas's own "drop to open" notice (`useWindowFileDrop`) steps aside. "Open as a photo" lets its drop
 * travel on to that window listener, which opens it exactly as a drop on the canvas would; never stop it here.
 */
export function AskReferenceDrop({ documentId, children, className = 'relative min-h-0 min-w-0' }: AskReferenceDropProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [panelLit, setPanelLit] = useState(false);
  const [photoHost, setPhotoHost] = useState<HTMLElement | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const depth = useRef({ panel: 0, photo: 0 });
  const documentRef = useRef(documentId);
  documentRef.current = documentId;

  const reset = useCallback(() => {
    depth.current = { panel: 0, photo: 0 };
    setPanelLit(false);
    setPhotoHost(null);
  }, []);

  useEffect(() => {
    if (documentId === null) { reset(); return; }
    const canvas = () => document.getElementById(CANVAS_AREA_ID);
    const enter = (event: globalThis.DragEvent) => {
      if (!dragCarriesImage(event.dataTransfer)) return;
      if (contains(wrapperRef.current, event.target)) {
        depth.current.panel += 1;
        event.preventDefault();
        setPanelLit(true);
        setRefusal(null);
        return;
      }
      const host = canvas();
      if (host && contains(host, event.target)) {
        depth.current.photo += 1;
        event.preventDefault();
        setPhotoHost(host);
      }
    };
    const leave = (event: globalThis.DragEvent) => {
      if (depth.current.panel > 0 && contains(wrapperRef.current, event.target)) {
        depth.current.panel -= 1;
        if (depth.current.panel === 0) setPanelLit(false);
        return;
      }
      if (depth.current.photo > 0 && contains(canvas(), event.target)) {
        depth.current.photo -= 1;
        if (depth.current.photo === 0) setPhotoHost(null);
      }
    };
    // Deferred: a state change inside the drop's own dispatch would unmount the half it is about to reach.
    const dropped = () => { setTimeout(reset, 0); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') reset(); };
    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', dropped, true);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', dropped, true);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', key);
    };
  }, [documentId, reset]);

  useEffect(() => {
    if (refusal === null) return;
    const timer = setTimeout(() => setRefusal(null), ASK_REFERENCE_REFUSAL_MS);
    return () => clearTimeout(timer);
  }, [refusal]);

  /** Over an "Add to Ask" target the drop is ours: allowed, and kept from the canvas's open-a-file fallback. */
  const takeOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };
  const showAsk = (event: DragEvent<HTMLElement>) => {
    takeOver(event);
    reset();
    const target = documentRef.current;
    const file = droppedImageFile(event.dataTransfer);
    if (target === null || file === null) return;
    void attachAskReferenceFile(target, file).then(outcome => {
      if (documentRef.current !== target) return;
      const name = file.name || 'image';
      if (outcome === 'too-large') setRefusal(ASK_REFERENCE_ATTACHMENT_COPY.tooLarge(name));
      else if (outcome === 'unreadable') setRefusal(ASK_REFERENCE_ATTACHMENT_COPY.unreadable(name));
      else if (outcome === 'staged') {
        // The image is in; the box takes the caret so the next thing typed says what it is for.
        focusUnlessTyping(wrapperRef.current?.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]'));
      }
    });
  };

  return <div ref={wrapperRef} className={className} data-ask-reference-drop="true" data-ask-reference-drop-lit={panelLit || undefined}>
    {children}
    {panelLit ? <div data-ask-reference-drop-overlay="true" onDragOver={takeOver} onDrop={showAsk}
      className="absolute inset-0 z-page flex animate-fade-in items-center justify-center rounded bg-[color-mix(in_srgb,var(--ask)_8%,var(--bg-panel))] outline-dashed outline-[1.5px] -outline-offset-4 outline-ask">
      <p className="pointer-events-none rounded bg-panel-raised px-2 py-1 text-[13px] leading-5 text-primary">{COPY.panelDrop}</p>
    </div> : null}
    {refusal !== null ? <p data-ask-reference-drop-refusal="true" role="status"
      className="pointer-events-none absolute inset-x-3 top-3 z-page break-words rounded border border-border bg-panel-raised px-2 py-1 text-[12px] leading-4 text-secondary">{refusal}</p> : null}
    {photoHost !== null ? createPortal(<div className="contents" data-automation-workspace-host="true"><AskPhotoDropSplit onShowAsk={showAsk} onTakeOver={takeOver} /></div>, photoHost) : null}
  </div>;
}

const HALF = 'flex min-w-0 items-center justify-center rounded border border-dashed px-3 text-center text-[13px] font-medium leading-5 transition-colors duration-[var(--mo-swap)] ease-pro motion-reduce:transition-none';

/**
 * The two halves over the photo while an image is dragged with Ask open. Each half lights while the pointer is on it.
 * The left half only allows the drop and lets it bubble, so the canvas opens the file as it always has.
 */
function AskPhotoDropSplit({ onShowAsk, onTakeOver }: Readonly<{ onShowAsk: (event: DragEvent<HTMLElement>) => void; onTakeOver: (event: DragEvent<HTMLElement>) => void }>) {
  const [over, setOver] = useState<'open' | 'ask' | null>(null);
  const lit = (half: 'open' | 'ask') => over === half
    ? ' border-ask bg-[color-mix(in_srgb,var(--ask)_14%,var(--bg-panel))] text-primary'
    : ' border-border bg-[color-mix(in_srgb,var(--bg-panel)_82%,transparent)] text-secondary';
  return <div data-ask-photo-drop="true" className="absolute inset-0 z-[20] grid animate-fade-in grid-cols-2 gap-3 p-3">
    <div data-ask-photo-drop-half="open" className={HALF + lit('open')}
      onDragEnter={() => setOver('open')} onDragLeave={() => setOver(current => current === 'open' ? null : current)}
      onDragOver={event => { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; }}>
      <span className="pointer-events-none">{COPY.openAsPhoto}</span>
    </div>
    <div data-ask-photo-drop-half="ask" className={HALF + lit('ask')}
      onDragEnter={() => setOver('ask')} onDragLeave={() => setOver(current => current === 'ask' ? null : current)}
      onDragOver={onTakeOver} onDrop={onShowAsk}>
      <span className="pointer-events-none">{COPY.showAsk}</span>
    </div>
  </div>;
}
