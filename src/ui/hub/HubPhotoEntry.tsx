import { ClipboardPaste, FilePlus2, FolderOpen } from 'lucide-react';

import { emptyCanvasActionMeta } from '@/lib/shell/emptyCanvas';
import { warmEditorEntry } from '@/lib/shell/hubOpenTransition';
import { Tooltip } from '@/ui/primitives';
import { START_SECTION_COPY } from './startSectionCopy';

export interface HubPhotoEntryProps {
  onOpenFilePicker: () => void;
  prominent?: boolean;
  onPasteImage: () => void;
  onOpenNewDocumentSetup: () => void;
}

/** The same photo entry on an empty device and above the saved-project grid. */
export function HubPhotoEntry({ onOpenFilePicker, onPasteImage, onOpenNewDocumentSetup, prominent = true }: HubPhotoEntryProps) {
  const open = emptyCanvasActionMeta('open');
  const paste = emptyCanvasActionMeta('paste');
  const blank = emptyCanvasActionMeta('new');
  return (
    <div className="py-8 [@media(max-height:760px)]:py-5" data-hub-drop-hint="true">
      <h2 className="text-[28px] font-semibold leading-tight tracking-tight text-primary">{START_SECTION_COPY.dropHeadline}</h2>
      <p className="mt-2 text-[13px] leading-5 text-secondary">{__AGENT_RUNS__ ? START_SECTION_COPY.description : START_SECTION_COPY.manualDescription}</p>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Tooltip content={open.tooltip} side="bottom">
          <button className={`focus-ring inline-flex h-7 items-center gap-2 rounded px-4 text-[13px] font-semibold transition-colors [@media(pointer:coarse)]:h-11 ${prominent ? 'bg-action text-white hover:bg-action-hover' : 'bg-[var(--control-fill)] text-primary hover:bg-[var(--control-hover)]'}`} onClick={onOpenFilePicker} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
            <FolderOpen aria-hidden="true" className="h-4 w-4" /><span>{open.label}</span>
          </button>
        </Tooltip>
        <button aria-label={paste.ariaLabel} className="focus-ring inline-flex h-7 items-center gap-2 rounded px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11" onClick={onPasteImage} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
          <ClipboardPaste aria-hidden="true" className="h-3.5 w-3.5" /><span>{paste.label}</span>
        </button>
        <Tooltip content={blank.tooltip} side="bottom">
          <button aria-label={blank.ariaLabel} className="focus-ring inline-flex h-7 items-center gap-2 rounded px-3 text-[12px] text-secondary hover:bg-hover hover:text-primary [@media(pointer:coarse)]:h-11" onClick={onOpenNewDocumentSetup} onFocus={warmEditorEntry} onPointerDown={warmEditorEntry} onPointerEnter={warmEditorEntry} type="button">
            <FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" /><span>{blank.label}</span>
          </button>
        </Tooltip>
      </div>
      <p className="mt-3 text-[12px] text-muted">{START_SECTION_COPY.dropFormats}</p>
    </div>
  );
}
