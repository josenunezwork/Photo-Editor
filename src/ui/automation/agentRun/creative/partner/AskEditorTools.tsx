import { useRef, useState, type RefObject } from 'react';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { persistRecentCommands, loadRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import { useEditorStore } from '@/state/editorStore';
import { useInspectorEffectUndo } from '@/ui/panels/properties/useInspectorEffectUndo';
import { ASK_CONTROL_CLASS, ASK_COPY } from './askCopy';

export interface AskEditorToolsProps {
  readonly commands: readonly PaletteCommand[];
  readonly getCommands: () => readonly PaletteCommand[];
  readonly composerRef: RefObject<HTMLTextAreaElement>;
  readonly alternative: boolean;
}

/** The human click invokes the same live menu closure as Search Commands. */
export function AskEditorTools({ commands, getCommands, composerRef, alternative }: AskEditorToolsProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const documentId = useEditorStore(state => state.document?.id ?? null);
  const layerId = useEditorStore(state => state.activeLayerId);
  const undo = useInspectorEffectUndo({ active: true, documentId, layerId, rootRef });
  const [applied, setApplied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const run = (id: string) => {
    const command = getCommands().find(entry => entry.id === id);
    if (!command?.enabled) return;
    setFailed(false);
    persistRecentCommands(recentCommandsWith(loadRecentCommands(), id));
    try {
      let invoked = false;
      const invoke = () => {
        invoked = true;
        const result = command.run();
        if (result instanceof Promise) void result.catch(() => setFailed(true));
      };
      const changed = undo.observeMutation(invoke, command.title);
      if (!invoked) invoke();
      if (changed) setApplied(command.title);
      if (!command.automation?.requiresInput && !command.managesFocusOnClose) composerRef.current?.focus({ preventScroll: true });
    } catch { setFailed(true); }
  };
  const uniqueCommands = commands.filter((command, index) =>
    commands.findIndex(other => other.title.trim().toLowerCase() === command.title.trim().toLowerCase()) === index);
  if (uniqueCommands.length === 0 && !applied && !failed) return null;
  return <div ref={rootRef} className="grid min-w-0 gap-2" data-ask-editor-tools="true">
    {uniqueCommands.length > 0 ? <>
      <p className="text-[12px] leading-5 text-secondary">{alternative ? ASK_COPY.editorToolsAlternative : ASK_COPY.editorTools}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        {uniqueCommands.map(command => <div key={command.id} className="grid max-w-full gap-1">
          <button type="button" className={`${ASK_CONTROL_CLASS} max-w-full whitespace-normal break-words text-left`}
            data-ask-editor-command={command.id} disabled={!command.enabled} title={command.disabledReason}
            aria-describedby={!command.enabled && command.disabledReason ? `${command.id}-ask-reason` : undefined}
            onClick={() => run(command.id)}>{command.title}{command.automation?.requiresInput ? '…' : ''}</button>
          {!command.enabled && command.disabledReason ? <p id={`${command.id}-ask-reason`} className="break-words text-[11px] leading-4 text-secondary">{command.disabledReason}</p> : null}
        </div>)}
      </div>
    </> : null}
    {applied ? <p className="flex flex-wrap items-center gap-2 text-[12px] leading-5 text-secondary" data-ask-tool-receipt="true">
      {ASK_COPY.editorToolApplied(applied)}
      {undo.offerLabel !== null ? <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { undo.undo(); setApplied(null); composerRef.current?.focus({ preventScroll: true }); }}>{ASK_COPY.undoKeep}</button> : null}
    </p> : null}
    {failed ? <p role="alert" className="text-[12px] text-primary">{ASK_COPY.failedAction}</p> : null}
  </div>;
}
