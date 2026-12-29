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

import { failureWords, PROGRAM_BOX_COPY as COPY } from './programBoxCopy';
import { describeForProgram, openProgramBoxDraft, type ProgramBoxDraft } from './programBoxDraft';
import { gatherResults, nameOfResult, saveResult } from './programBoxResults';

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
  const runRef = useRef<AbortController | null>(null);

  useEffect(() => () => runRef.current?.abort(), []);
  useEffect(() => { draft?.show(!showsBefore); }, [draft, showsBefore]);
  useEffect(() => () => draft?.drop(), [draft]);

  const run = async (files: readonly File[] | null) => {
    const port = programBoxPort(), document = useEditorStore.getState().document;
    if (!port || !actions || (!files && !document)) return;
    const stop = new AbortController(), found: ProgramBoxResult[] = [];
    runRef.current = stop;
    setDraft(null); setResults([]); setTrouble(null); setShowsBefore(false); setProgress(COPY.photo);
    try {
      if (files) {
        let held = 0;
        for (const [index, file] of files.entries()) {
          setProgress(`${String(index + 1)} of ${String(files.length)}`);
          if (file.size > PROGRAM_BOX_LIMITS.itemBytes) throw new ProgramBoxError('input');
          const own = await runProgramInBox(port, {
            file: { name: file.name, kind: 'photoshop', width: 0, height: 0, layers: [] }, bytes: new Uint8Array(await file.arrayBuffer()), program, readLayer: () => Promise.resolve(null),
          }, stop.signal);
          gatherResults(found, own, file.name, files.map(({ name }) => name));
          held = found.reduce((sum, { bytes }) => sum + bytes.byteLength, 0);
          if (held > PROGRAM_BOX_LIMITS.resultBytes) { setTrouble(COPY.full); break; }
        }
      } else if (document) {
        const { file, at } = describeForProgram(document);
        let reads = 0;
        found.push(...await runProgramInBox(port, {
          file, bytes: null, program,
          readLayer: async (id) => {
            const layer = at.get(id), read = layer ? await readLayerPixels(document, { ...layer, visible: true }, (reads += 1), stop.signal) : null;
            return read ? new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) : null;
          },
        }, stop.signal));
        const layers = found.filter((one): one is LayerResult => one.kind === 'layer');
        const opened = layers.length > 0 ? await openProgramBoxDraft(actions, document, layers, stop.signal, setTrouble) : null;
        if (stop.signal.aborted) { if (opened && typeof opened !== 'string') opened.drop(); return; }
        if (typeof opened === 'string') setTrouble(opened); else setDraft(opened);
      }
      if (found.length === 0) setTrouble(COPY.nothing);
    } catch (error) {
      if (!stop.signal.aborted) setTrouble(failureWords(error instanceof ProgramBoxError ? error : new ProgramBoxError('crashed')));
    } finally {
      port.end();
      if (runRef.current === stop) { setResults(found); setProgress(null); }
    }
  };

  const keep = () => { const refusal = draft?.keep(); if (refusal) setTrouble(refusal); else close(); };
  const busy = progress !== null, canRun = !busy && program.trim() !== '', files = results.filter(({ kind }) => kind !== 'layer');

  return (
    <Dialog footer={<PhotoSheetFooter canKeep={draft !== null && !busy} copy={COPY} onBefore={setShowsBefore} onCancel={close} onKeep={keep} showsBefore={showsBefore} />}
      icon={SquareCode} initialFocusRef={textRef} onOpenChange={(next) => { if (!next) close(); }} open overlayClassName={PHOTO_SHEET_OVERLAY_CLASS}
      surfaceClassName="!z-[51]" surfaceStyle={surfaceStyle} surfaceWidthClass="w-[min(420px,calc(100vw-24px))]" title={COPY.title} tone="tool">
      <div aria-busy={busy} className="flex flex-col gap-3">
        <p className="text-[12px] leading-4 text-secondary">{COPY.about}</p>
        <textarea aria-label={COPY.program} className="focus-ring h-44 w-full resize-y rounded-md border border-subtle bg-transparent p-2 font-mono text-[12px] leading-4 text-primary" onChange={event => setProgram(event.target.value)}
          placeholder={COPY.program} readOnly={busy} ref={textRef} spellCheck={false} value={program} />
        <div className="flex items-center gap-2">
          {busy ? <button className={BUTTON_SECONDARY} onClick={() => runRef.current?.abort()} type="button">{COPY.stop}</button> : <>
            <button className={BUTTON_PRIMARY} disabled={!canRun} onClick={() => void run(null)} type="button">{COPY.run}</button>
            <button className={BUTTON_SECONDARY} disabled={!canRun} onClick={() => filesRef.current?.click()} type="button">{COPY.files}</button>
          </>}
          {busy ? <span className="flex items-center gap-2 text-[12px] text-secondary" role="status"><BusyMark />{progress}</span> : null}
          <input accept=".psd,.psb" className="hidden" multiple onChange={(event) => { const chosen = [...event.target.files ?? []].slice(0, 200); event.target.value = ''; if (chosen.length > 0) void run(chosen); }} ref={filesRef} type="file" />
        </div>
        {trouble ? <p className="text-[12px] leading-4 text-primary [overflow-wrap:anywhere]" role="alert">{trouble}</p> : null}
        {results.length > 0 ? (
          <ul aria-label={COPY.results} className="flex max-h-48 flex-col gap-1 overflow-y-auto text-[12px] leading-4 text-primary">
            {results.map((result, index) => (
              <li className="flex min-h-7 items-center justify-between gap-2" key={index}>
                <span className="min-w-0 truncate">{nameOfResult(result)}</span>
                {result.kind === 'layer' ? null : <button className={BUTTON_CHIP} onClick={() => saveResult(result)} type="button">{COPY.save}</button>}
              </li>
            ))}
          </ul>
        ) : null}
        {files.length > 1 ? <button className={`${BUTTON_SECONDARY} self-start`} onClick={() => { files.forEach(saveResult); }} type="button">{COPY.saveAll}</button> : null}
      </div>
    </Dialog>
  );
}
