import { useEffect, useRef, useState } from 'react';
import { SquareCode } from 'lucide-react';

import { PROGRAM_BOX_LIMITS, ProgramBoxError, type ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';
import { programBoxPort, runProgramInBox } from '@/lib/automation/generalImage/capability/programBoxRun';
import { useProgramBoxWindow } from '@/lib/shell/programBoxWindowState';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { readLayerPixels } from '@/ui/canvas/line-up-lazy/lineUpPhotosJob';
import { PHOTO_SHEET_OVERLAY_CLASS, usePhotoSheetOverPanels } from '@/ui/dialogs/photoSheet';
import { PhotoSheetFooter } from '@/ui/dialogs/PhotoSheetParts';
import { usePhotoSheetPreviewHold } from '@/ui/dialogs/usePhotoSheetPreviewHold';
import { Dialog } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_CHIP, BUTTON_PRIMARY, BUTTON_SECONDARY } from '@/ui/primitives/buttonStyles';
import { TEXT_AREA_CLASS } from '@/ui/primitives/textFieldClass';

import { failureWords, PROGRAM_BOX_COPY as COPY } from './programBoxCopy';
import { describeForProgram, openProgramBoxDraft, type ProgramBoxDraft } from './programBoxDraft';
import { nameOfResult, notesOf, PROGRAM_BOX_FILES, readForProgram, saveResults } from './programBoxResults';

export function ProgramBoxWindow() {
  return useProgramBoxWindow(state => state.open) ? <ProgramBoxSheet /> : null;
}

const close = (): void => useProgramBoxWindow.setState({ open: false });
type LayerResult = Extract<ProgramBoxResult, { readonly kind: 'layer' }>;

function ProgramBoxSheet() {
  usePhotoSheetPreviewHold();
  const actions = useCanvasActions(), surfaceStyle = usePhotoSheetOverPanels(true), textRef = useRef<HTMLTextAreaElement>(null), filesRef = useRef<HTMLInputElement>(null);
  const [program, setProgram] = useState(''), [progress, setProgress] = useState<string | null>(null), [trouble, setTrouble] = useState<string | null>(null);
  const [results, setResults] = useState<readonly ProgramBoxResult[]>([]), [draft, setDraft] = useState<ProgramBoxDraft | null>(null), [showsBefore, setShowsBefore] = useState(false);
  const [saving, setSaving] = useState<string | null>(null), [saved, setSaved] = useState<string | null>(null);
  /** What the program said to the person, and what the kit says about a copy. */
  const [said, setSaid] = useState<readonly string[]>([]);
  const chosenRef = useRef<ReadonlyMap<string, File>>(new Map());
  const runRef = useRef<AbortController | null>(null);

  useEffect(() => () => runRef.current?.abort(), []);
  useEffect(() => { draft?.show(!showsBefore); }, [draft, showsBefore]);
  useEffect(() => () => draft?.drop(), [draft]);

  const run = async (files: readonly File[] | null) => {
    const port = programBoxPort(), document = useEditorStore.getState().document;
    if (!port || !actions || (!files && !document)) return;
    const stop = new AbortController(), chosen = new Map((files ?? []).map(file => [file.name, file]));
    let found: readonly ProgramBoxResult[] = [];
    runRef.current = stop;
    chosenRef.current = chosen;
    // Here and not at the end: by then another run may have the box.
    stop.signal.addEventListener('abort', () => port.end(), { once: true });
    setDraft(null); setSaved(null); setResults([]); setSaid([]); setTrouble(null); setShowsBefore(false); setProgress(COPY.running);
    try {
      let reads = 0;
      const { open, at } = !files && document ? describeForProgram(document) : { open: null, at: new Map<number, never>() };
      const outcome = await runProgramInBox(port, {
        folder: { files: [...chosen.keys()], open }, program,
        readFile: async (name) => {
          const file = chosen.get(name);
          setProgress(`${String(reads += 1)} of ${String(chosen.size)}`);
          return file && file.size <= PROGRAM_BOX_LIMITS.itemBytes ? readForProgram(file) : null;
        },
        readLayer: async (id) => {
          const layer = at.get(id), read = document && layer ? await readLayerPixels(document, { ...layer, visible: true }, (reads += 1), stop.signal) : null;
          return read ? new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
        },
      }, stop.signal);
      found = outcome.results;
      const words = [outcome.answer?.say ?? outcome.printed, ...notesOf(found)].filter(Boolean);
      setSaid(words);
      const layers = found.filter((one): one is LayerResult => one.kind === 'layer');
      const opened = document && layers.length > 0 ? await openProgramBoxDraft(actions, document, layers, stop.signal, setTrouble) : null;
      if (stop.signal.aborted) { if (opened && typeof opened !== 'string') opened.drop(); return; }
      if (typeof opened === 'string') setTrouble(opened); else setDraft(opened);
      if (found.length === 0 && words.length === 0) setTrouble(COPY.nothing);
    } catch (error) {
      if (!stop.signal.aborted) setTrouble(failureWords(error instanceof ProgramBoxError ? error : new ProgramBoxError('crashed')));
    } finally {
      if (!stop.signal.aborted) port.end();
      if (runRef.current === stop) { setResults(found); setProgress(null); }
    }
  };

  const save = async (wanted: readonly ProgramBoxResult[]) => {
    if (saving !== null) return;
    setSaved(null);
    try { await saveResults(wanted, name => chosenRef.current.get(name), at => setSaving(COPY.saving(at, wanted.length))); setSaved(COPY.saved); }
    catch (error) { setSaved(error instanceof Error ? error.message : COPY.notSaved); }
    finally { setSaving(null); }
  };
  const keep = () => { const refusal = draft?.keep(); if (refusal) setTrouble(refusal); else close(); };
  const busy = progress !== null, canRun = !busy && saving === null && program.trim() !== '', files = results.filter(({ kind }) => kind !== 'layer');

  return (
    <Dialog footer={<PhotoSheetFooter canKeep={draft !== null && !busy} copy={COPY} onBefore={setShowsBefore} onCancel={close} onKeep={keep} showsBefore={showsBefore} />}
      icon={SquareCode} initialFocusRef={textRef} onOpenChange={(next) => { if (!next) close(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(420px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={busy} className="flex flex-col gap-3">
        <p className="text-[12px] leading-4 text-secondary">{COPY.about}</p>
        <textarea aria-label={COPY.program} className={`${TEXT_AREA_CLASS.panel} min-h-[176px] resize-y font-mono`} onChange={event => setProgram(event.target.value)}
          placeholder={COPY.program} readOnly={busy} ref={textRef} spellCheck={false} value={program} />
        <div className="flex items-center gap-2">
          {busy ? <button className={BUTTON_SECONDARY} onClick={() => runRef.current?.abort()} type="button">{COPY.stop}</button> : <>
            <button className={BUTTON_PRIMARY} disabled={!canRun} onClick={() => void run(null)} type="button">{COPY.run}</button>
            <button className={BUTTON_SECONDARY} disabled={!canRun} onClick={() => filesRef.current?.click()} type="button">{COPY.files}</button>
          </>}
          {busy ? <span className="flex items-center gap-2 text-[12px] text-secondary" role="status"><BusyMark />{progress}</span> : null}
          <input accept={PROGRAM_BOX_FILES} className="hidden" multiple onChange={(event) => { const chosen = [...event.target.files ?? []]; event.target.value = ''; if (chosen.length > 0) void run(chosen); }} ref={filesRef} type="file" />
        </div>
        {trouble ? <p className="text-[12px] leading-4 text-primary [overflow-wrap:anywhere]" role="alert">{trouble}</p> : null}
        {said.length > 0 ? <div className="flex max-h-40 flex-col gap-1 overflow-y-auto whitespace-pre-wrap text-[12px] leading-4 text-primary [overflow-wrap:anywhere]" role="status">{said.map((words, index) => <p key={index}>{words}</p>)}</div> : null}
        {results.length > 0 ? (
          <ul aria-label={COPY.results} className="flex max-h-48 flex-col gap-1 overflow-y-auto text-[12px] leading-4 text-primary">
            {results.map((result, index) => (
              <li className="flex min-h-7 items-center justify-between gap-2" key={index}>
                <span className="min-w-0 truncate">{nameOfResult(result)}</span>
                {result.kind === 'layer' ? null : <button className={BUTTON_CHIP} aria-disabled={saving !== null || undefined} onClick={() => void save([result])} type="button">{COPY.save}</button>}
              </li>
            ))}
          </ul>
        ) : null}
        {files.length > 0 ? (
          <div className="flex items-center gap-2">
            {files.length > 1 ? <button className={BUTTON_SECONDARY} aria-disabled={saving !== null || undefined} onClick={() => void save(files)} type="button">{COPY.saveAll}</button> : null}
            <span className="flex min-w-0 items-center gap-2 text-[12px] leading-4 text-secondary [overflow-wrap:anywhere]" role="status">{saving ? <><BusyMark />{saving}</> : saved}</span>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
