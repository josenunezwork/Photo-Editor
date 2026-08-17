import { Check, ChevronLeft, ChevronRight, FilePlus2, GripVertical, History, ImagePlus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';
import { CREATIVE_STUDIO_V1, parseCreativeStudioBriefV1, type CreativeStudioBriefV1, type CreativeDirectionV1, type DesignCritiqueV1, type ReferenceBoardV1, type StudioDecisionV1, type StudioDigest, type StudioSourceBindingV1 } from '@/lib/automation/studio/contracts';

export type CreativeStudioStage = 'brief' | 'references' | 'directions' | 'refine' | 'deliver';
// Keep this table local until the lazy Studio preset catalog lands. Its ids are
// canonical, so replacing this with that catalog is a mechanical import-only
// change rather than a data migration.
export type StudioDirectionId = 'editorial-hero' | 'asymmetric-poster' | 'minimal-quote';

export interface CreativeStudioController {
  readonly sourceAvailable: boolean;
  readonly sourceStale: boolean;
  readonly activation: 'not-requested' | 'ready' | 'used';
  /** Digest-bound host snapshot; never a document handle or preview bytes. */
  readonly source?: StudioSourceBindingV1 | null;
  readonly briefDigest?: StudioDigest | null;
  readonly referenceBoardDigest?: StudioDigest | null;
  readonly candidateDigest?: StudioDigest | null;
  readonly previewDigest?: StudioDigest | null;
  readonly decisionDigest?: StudioDigest | null;
  saveBrief: (brief: CreativeStudioBriefV1) => Promise<Readonly<{ briefDigest: StudioDigest }> | null>;
  /** The host owns bytes, decoding, dimensions, and all durable digests. */
  saveReferences: (input: Readonly<{ files: readonly File[]; roles: readonly string[] }>) => Promise<Readonly<{ board: ReferenceBoardV1; referenceBoardDigest: StudioDigest }> | null>;
  submitDirection: (input: Readonly<{ presetId: StudioDirectionId; briefDigest: StudioDigest; referenceBoardDigest: StudioDigest }>) => Promise<Readonly<{ direction: CreativeDirectionV1; directionDigest: StudioDigest; candidateDigest: StudioDigest; previewDigest: StudioDigest }> | null>;
  submitCritique: (critique: DesignCritiqueV1) => Promise<Readonly<{ critiqueDigest: StudioDigest }> | null>;
  submitDecision: (decision: StudioDecisionV1) => Promise<Readonly<{ decisionDigest: StudioDigest }> | null>;
  invalidatePublicationActivation: () => void;
  requestPublicationActivation: (input: Readonly<{ source: StudioSourceBindingV1; briefDigest: StudioDigest; referenceBoardDigest: StudioDigest; candidateDigest: StudioDigest; previewDigest: StudioDigest; decisionDigest: StudioDigest }>) => Promise<boolean>;
  publishAsNewEditableDesign: () => Promise<boolean>;
}

export interface CreativeStudioWorkspaceProps {
  readonly active: boolean;
  readonly controller: CreativeStudioController | null;
  readonly focusRequest: number;
  readonly onClose: () => void;
  readonly returnFocusRef: MutableRefObject<HTMLElement | null>;
}

interface BriefDraft {
  objective: string;
  audience: string;
  deliverable: string;
  hierarchy: string;
  requiredCopy: string;
  constraints: string;
  acceptance: string;
}

interface ReferenceDraft { id: number; name: string; role: string; }
interface StudioEvidence { briefDigest?: StudioDigest; referenceBoardDigest?: StudioDigest; candidateDigest?: StudioDigest; previewDigest?: StudioDigest; decisionDigest?: StudioDigest; source?: StudioSourceBindingV1; }

const stages: ReadonlyArray<{ id: CreativeStudioStage; label: string }> = [
  { id: 'brief', label: 'Brief' },
  { id: 'references', label: 'References' },
  { id: 'directions', label: 'Directions' },
  { id: 'refine', label: 'Refine' },
  { id: 'deliver', label: 'Deliver' },
];
const directions: ReadonlyArray<{ id: StudioDirectionId; name: string; summary: string; }> = [
  { id: 'editorial-hero', name: 'Editorial Signal', summary: 'Clear hierarchy, an assertive focal crop, and generous type rhythm.' },
  { id: 'asymmetric-poster', name: 'Expressive Color', summary: 'Image-led energy with a warmer treatment and compact supporting copy.' },
  { id: 'minimal-quote', name: 'Quiet Precision', summary: 'Restrained palette, confident space, and a single readable message.' },
];
const initialBrief: BriefDraft = { objective: '', audience: '', deliverable: '', hierarchy: '', requiredCopy: '', constraints: '', acceptance: '' };

function isBriefReady(brief: BriefDraft): boolean {
  return Object.values(brief).every((value) => value.trim().length > 0) && parsedBrief(brief) !== null;
}

function briefLines(value: string): readonly string[] {
  return value.split('\n').map((line) => line.trim()).filter(Boolean);
}

function parsedBrief(brief: BriefDraft): CreativeStudioBriefV1 | null {
  return parseCreativeStudioBriefV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: brief.objective.trim(), audience: brief.audience.trim(), deliverable: brief.deliverable.trim(), hierarchy: briefLines(brief.hierarchy), requiredCopy: briefLines(brief.requiredCopy), constraints: briefLines(brief.constraints), acceptanceCriteria: briefLines(brief.acceptance) });
}

function stageIndex(stage: CreativeStudioStage): number {
  return stages.findIndex((item) => item.id === stage);
}

function nextStage(stage: CreativeStudioStage): CreativeStudioStage {
  return stages[Math.min(stages.length - 1, stageIndex(stage) + 1)]!.id;
}

function previousStage(stage: CreativeStudioStage): CreativeStudioStage {
  return stages[Math.max(0, stageIndex(stage) - 1)]!.id;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return;
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return reduced;
}

export function CreativeStudioWorkspace({ active, controller, focusRequest, onClose, returnFocusRef }: CreativeStudioWorkspaceProps) {
  const [stage, setStage] = useState<CreativeStudioStage>('brief');
  const [brief, setBrief] = useState<BriefDraft>(initialBrief);
  const [references, setReferences] = useState<ReferenceDraft[]>([]);
  const [direction, setDirection] = useState<StudioDirectionId | null>(null);
  const [keep, setKeep] = useState('');
  const [change, setChange] = useState('');
  const [avoid, setAvoid] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [published, setPublished] = useState(false);
  const [evidence, setEvidence] = useState<StudioEvidence>({});
  const [publicationPending, setPublicationPending] = useState(false);
  const [status, setStatus] = useState('Creative Studio is ready for a local brief.');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reducedMotion = useReducedMotion();
  const briefReady = isBriefReady(brief);
  const selectedDirection = directions.find((item) => item.id === direction) ?? null;
  const activationReady = controller?.activation === 'ready' && !controller.sourceStale;
  const canPublish = Boolean(
    controller?.sourceAvailable && !controller.sourceStale && evidence.source
    && evidence.briefDigest && evidence.referenceBoardDigest && evidence.candidateDigest
    && evidence.previewDigest && evidence.decisionDigest && activationReady && !published && !publicationPending,
  );

  useEffect(() => {
    if (!active) return;
    const current = document.activeElement;
    if (current instanceof HTMLElement && current !== document.body && !current.closest('[data-creative-studio-workspace]')) {
      returnFocusRef.current = current;
    }
    headingRef.current?.focus();
  }, [active, focusRequest, returnFocusRef]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onClose]);

  // Every local Studio input invalidates any activation. The checked host owns
  // the actual token; UI state only tells it that its bound evidence drifted.
  useEffect(() => {
    controller?.invalidatePublicationActivation();
    setEvidence((current) => ({ ...current, candidateDigest: undefined, previewDigest: undefined, decisionDigest: undefined }));
  }, [brief, references, direction, keep, change, avoid, controller]);

  const addFiles = (files: FileList | null): void => {
    if (!files?.length) return;
    const acceptedTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const accepted = Array.from(files).filter((file) => acceptedTypes.has(file.type) && file.size > 0 && file.size <= 10 * 1024 * 1024);
    const next = accepted.slice(0, Math.max(0, 24 - references.length)).map((file, index) => ({
      id: Date.now() + index,
      name: file.name,
      role: 'Mood',
    }));
    if (next.length) setReferences((current) => [...current, ...next]);
    setStatus(next.length === 0 ? 'Choose PNG, JPEG, or WebP files up to 10 MB for the local reference board.' : next.length === 1 ? 'Reference metadata added for host review.' : `${next.length} reference metadata entries added for host review.`);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    addFiles(event.dataTransfer.files);
  };

  const moveReference = (index: number, delta: number): void => {
    const target = index + delta;
    if (target < 0 || target >= references.length) return;
    setReferences((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      if (!item) return current;
      next.splice(target, 0, item);
      return next;
    });
    setStatus('Reference order updated locally.');
  };
  const setReferenceRole = (id: number, role: string): void => {
    setReferences((current) => current.map((item) => item.id === id ? { ...item, role } : item));
    setStatus('Reference role updated locally.');
  };

  const submitCritique = (): void => {
    if (![keep, change, avoid].every((value) => value.trim())) {
      setStatus('Add a Keep, Change, and Avoid note before saving this review.');
      return;
    }
    setHistory((current) => [`${selectedDirection?.name ?? 'Direction'} review`, ...current]);
    setStatus('Review saved to this local Studio session.');
  };

  if (!controller) {
    return <section aria-label="Creative Studio" className="absolute inset-0 z-40 grid place-items-center bg-app p-6" data-non-editor-workspace-host="true"><div className="max-w-md rounded border border-border bg-panel p-5 text-center"><h1 className="text-[16px] font-semibold text-primary">Creative Studio Is Unavailable</h1><p className="mt-2 text-[13px] leading-5 text-secondary">A reviewed Studio host must be ready before this workspace can accept a brief or publish a new editable design.</p><button className="focus-ring mt-5 min-h-11 rounded border border-control px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={onClose} type="button">Return to Editor</button></div></section>;
  }

  const publish = async (): Promise<void> => {
    if (!canPublish || publicationPending) return;
    setPublicationPending(true);
    try {
      const succeeded = await controller.publishAsNewEditableDesign();
      setPublished(succeeded);
      setStatus(succeeded ? 'Opened a new editable design.' : 'The selected design could not be published. The source document remains unchanged.');
    } catch {
      setStatus('The selected design could not be published. The source document remains unchanged.');
    } finally {
      setPublicationPending(false);
    }
  };

  const requestActivation = async (): Promise<void> => {
    if (!controller.sourceAvailable || controller.sourceStale || !controller.source
      || !controller.briefDigest || !controller.referenceBoardDigest || !controller.candidateDigest
      || !controller.previewDigest || !controller.decisionDigest) {
      setStatus('Publication activation needs current, host-bound brief, reference, candidate, preview, and decision digests.');
      return;
    }
    try {
      const ready = await controller.requestPublicationActivation({
        source: controller.source,
        briefDigest: controller.briefDigest,
        referenceBoardDigest: controller.referenceBoardDigest,
        candidateDigest: controller.candidateDigest,
        previewDigest: controller.previewDigest,
        decisionDigest: controller.decisionDigest,
      });
      setStatus(ready ? 'Publication activation is ready for the current reviewed design.' : 'Publication activation was not granted for this design.');
    } catch {
      setStatus('Publication activation could not be requested. The source document remains unchanged.');
    }
  };

  const continueStage = async (): Promise<void> => {
    if (stage === 'brief') {
      const parsed = parsedBrief(brief);
      if (!parsed) return;
      try {
        if (!await controller.saveBrief(parsed)) {
          setStatus('The checked host did not accept this brief yet.');
          return;
        }
      } catch {
        setStatus('The checked host could not save this brief.');
        return;
      }
    } else if (stage === 'references') {
      // No reviewed byte-intake adapter is injected yet. Do not transfer local
      // files or fabricate the parser-valid board and digest it must return.
      setStatus('Reference intake needs a reviewed host adapter before directions can be generated.');
      return;
    }
    setStage(nextStage(stage));
  };

  let stageContent: ReactNode;
  switch (stage) {
    case 'brief': stageContent = <BriefStage brief={brief} onChange={setBrief} />; break;
    case 'references': stageContent = <ReferencesStage fileInputRef={fileInputRef} onAddFiles={addFiles} onDrop={onDrop} onMove={moveReference} onRemove={(id) => setReferences((current) => current.filter((item) => item.id !== id))} onRoleChange={setReferenceRole} references={references} />; break;
    case 'directions': stageContent = <DirectionsStage direction={direction} onChange={setDirection} />; break;
    case 'refine': stageContent = <RefineStage avoid={avoid} change={change} history={history} keep={keep} onAvoid={setAvoid} onChange={setChange} onKeep={setKeep} onSave={submitCritique} selectedDirection={selectedDirection} />; break;
    case 'deliver': stageContent = <DeliverStage activationReady={activationReady} briefReady={briefReady} canPublish={canPublish} onPublish={() => void publish()} onRequestActivation={() => void requestActivation()} publicationPending={publicationPending} published={published} selectedDirection={selectedDirection} sourceAvailable={controller.sourceAvailable} sourceStale={controller.sourceStale} />; break;
  }

  const unlockedStage = !briefReady ? 0 : references.length === 0 ? 1 : direction === null ? 2 : history.length === 0 ? 3 : 4;
  const canContinue = stage !== 'deliver' && stageIndex(stage) < unlockedStage;
  const nextLabel = stage === 'brief' && !briefReady ? 'Complete Brief' : stage === 'directions' && !direction ? 'Choose a Direction' : 'Continue';

  return (
    <section aria-label="Creative Studio" className="absolute inset-0 z-40 flex min-h-0 flex-col bg-app" data-creative-studio-workspace="true" data-non-editor-workspace-host="true" data-reduced-motion={reducedMotion ? 'true' : 'false'}>
      <div aria-live="polite" className="sr-only" role="status">{status}</div>
      <header className="flex min-h-12 shrink-0 items-center justify-between border-b border-strong bg-panel px-3 sm:px-5">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted">Creative Studio</p>
          <h1 className="truncate text-[14px] font-semibold text-primary" ref={headingRef} tabIndex={-1}>Design directions, reviewed locally</h1>
          <p className="mt-0.5 text-[11px] text-secondary" role="status">{status}</p>
        </div>
        <button aria-label="Return to editor" className="focus-ring min-h-11 rounded border border-control px-3 text-[12px] font-medium text-primary hover:bg-hover" onClick={onClose} type="button"><X aria-hidden="true" className="mr-1 inline h-4 w-4" />Editor</button>
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[176px_minmax(0,1fr)]">
        <nav aria-label="Creative Studio stages" className="flex min-h-0 gap-1 overflow-x-auto border-b border-strong bg-panel p-2 lg:flex-col lg:overflow-y-auto lg:border-b-0 lg:border-r">
          {stages.map((item, index) => <button aria-current={stage === item.id ? 'step' : undefined} aria-label={`${item.label}${index > unlockedStage ? ' locked' : ''}`} className={'focus-ring min-h-11 shrink-0 rounded px-3 text-left text-[12px] font-medium ' + (stage === item.id ? 'bg-accent-muted text-primary' : 'text-secondary hover:bg-hover hover:text-primary')} disabled={index > unlockedStage} key={item.id} onClick={() => setStage(item.id)} type="button"><span className="mr-2 text-muted">0{index + 1}</span>{item.label}</button>)}
        </nav>
        <div className="min-h-0 overflow-y-auto" data-creative-studio-scroll-owner="true">
          <div className="mx-auto grid min-h-full max-w-6xl gap-4 p-3 pb-28 sm:p-6 lg:grid-cols-[minmax(0,1fr)_280px]">
            <main className="min-w-0">{stageContent}</main>
            <aside className="hidden rounded border border-border bg-panel p-4 lg:block">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted">Session review</p>
              <p className="mt-2 text-[13px] leading-5 text-secondary">Studio keeps your brief, references, direction choice, and review notes together. No draft can alter the source document.</p>
              <dl className="mt-4 space-y-2 text-[12px]"><StatusRow label="Brief" ready={briefReady} /><StatusRow label="References" ready={references.length > 0} /><StatusRow label="Direction" ready={direction !== null} /><StatusRow label="Activation" ready={activationReady} /></dl>
            </aside>
          </div>
        </div>
      </div>
      <footer className="sticky bottom-0 z-10 flex min-h-16 shrink-0 items-center justify-between gap-2 border-t border-strong bg-panel-raised px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        <button className="focus-ring min-h-11 rounded border border-control px-3 text-[12px] font-medium text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={stage === 'brief'} onClick={() => setStage(previousStage(stage))} type="button"><ChevronLeft aria-hidden="true" className="mr-1 inline h-4 w-4" />Back</button>
        {stage === 'deliver' ? <span className="text-right text-[12px] text-secondary">The source document remains unchanged.</span> : <button className="focus-ring min-h-11 rounded border border-action-border bg-action px-4 text-[12px] font-semibold text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={!canContinue} onClick={() => void continueStage()} type="button">{nextLabel}<ChevronRight aria-hidden="true" className="ml-1 inline h-4 w-4" /></button>}
      </footer>
    </section>
  );
}

function StatusRow({ label, ready }: { label: string; ready: boolean }) { return <div className="flex items-center justify-between"><dt className="text-secondary">{label}</dt><dd className="text-primary">{ready ? 'Ready' : 'Needed'}</dd></div>; }

function Field({ label, value, onChange, multiline = false }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  const className = 'focus-ring mt-1 block min-h-11 w-full rounded border border-control bg-input px-3 py-2 text-[13px] text-primary placeholder:text-muted';
  const hasControl = /[\u0000-\u0009\u000b-\u001f\u007f]/u.test(value);
  const tooManyLines = multiline && value.split('\n').filter((line) => line.trim()).length > 12;
  const invalid = value.length > 1024 || hasControl || tooManyLines;
  const id = `studio-${label.toLowerCase().replace(/\W+/gu, '-')}-guidance`;
  const guidance = tooManyLines ? 'Use at most 12 non-empty lines.' : hasControl ? 'Use plain text; control characters are not allowed.' : invalid ? 'Use plain text up to 1,024 characters.' : multiline ? 'Plain text, up to 1,024 characters and 12 non-empty lines.' : 'Plain text, up to 1,024 characters.';
  return <label className="block text-[12px] font-medium text-primary">{label}{multiline ? <textarea aria-describedby={id} aria-invalid={invalid || undefined} className={className + ' min-h-20 resize-y'} maxLength={1024} onChange={(event) => onChange(event.target.value)} value={value} /> : <input aria-describedby={id} aria-invalid={invalid || undefined} className={className} maxLength={1024} onChange={(event) => onChange(event.target.value)} value={value} />}<span aria-live={invalid ? 'polite' : undefined} className={invalid ? 'mt-1 block text-[11px] text-primary' : 'mt-1 block text-[11px] text-muted'} id={id}>{guidance}</span></label>;
}

function BriefStage({ brief, onChange }: { brief: BriefDraft; onChange: (brief: BriefDraft) => void }) {
  const set = (key: keyof BriefDraft) => (value: string) => onChange({ ...brief, [key]: value });
  return <><StageTitle eyebrow="01 · Brief" title="Give the design team a real brief" body="Every field is required before directions are compared. This local brief does not grant edit or publication authority." /><div className="grid gap-4 sm:grid-cols-2"><Field label="Objective" onChange={set('objective')} value={brief.objective} /><Field label="Audience" onChange={set('audience')} value={brief.audience} /><Field label="Deliverable" onChange={set('deliverable')} value={brief.deliverable} /><Field label="Hierarchy" onChange={set('hierarchy')} value={brief.hierarchy} /><Field label="Required Copy" multiline onChange={set('requiredCopy')} value={brief.requiredCopy} /><Field label="Constraints" multiline onChange={set('constraints')} value={brief.constraints} /><div className="sm:col-span-2"><Field label="Acceptance Criteria" multiline onChange={set('acceptance')} value={brief.acceptance} /></div></div></>;
}

function ReferencesStage({ references, fileInputRef, onAddFiles, onDrop, onMove, onRemove, onRoleChange }: { references: ReferenceDraft[]; fileInputRef: MutableRefObject<HTMLInputElement | null>; onAddFiles: (files: FileList | null) => void; onDrop: (event: DragEvent<HTMLDivElement>) => void; onMove: (index: number, delta: number) => void; onRemove: (id: number) => void; onRoleChange: (id: number, role: string) => void }) {
  return <><StageTitle eyebrow="02 · References" title="Build a local reference board" body="PNG, JPEG, and WebP files are capped at 10 MB each. The checked host must own byte intake, decoding, and digests; this shell keeps only ephemeral display metadata." /><input accept="image/png,image/jpeg,image/webp" aria-label="Choose local files" className="sr-only" multiple onChange={(event: ChangeEvent<HTMLInputElement>) => onAddFiles(event.target.files)} ref={fileInputRef} type="file" /><div className="rounded border border-dashed border-control bg-panel p-6 text-center" onDragOver={(event) => event.preventDefault()} onDrop={onDrop}><ImagePlus aria-hidden="true" className="mx-auto h-6 w-6 text-muted" /><p className="mt-2 text-[13px] text-primary">Drop local image references here</p><p className="mt-1 text-[12px] text-secondary">Up to 24 PNG, JPEG, or WebP files, 10 MB each.</p><button className="focus-ring mt-3 min-h-11 rounded border border-control px-3 text-[12px] font-medium hover:bg-hover" onClick={() => fileInputRef.current?.click()} type="button">Choose Local Files…</button></div><ul aria-label="Reference board" className="mt-4 space-y-2">{references.map((item, index) => <li className="flex min-h-12 items-center gap-2 rounded border border-border bg-panel p-2" key={item.id}><GripVertical aria-hidden="true" className="h-4 w-4 text-muted" /><span className="min-w-0 flex-1 truncate text-[12px] text-primary">{item.name}</span><select aria-label={`Role for ${item.name}`} className="focus-ring min-h-11 rounded border border-control bg-input px-2 py-1 text-[12px]" onChange={(event) => onRoleChange(item.id, event.target.value)} value={item.role}><option>Mood</option><option>Composition</option><option>Typography</option><option>Palette</option><option>Image treatment</option><option>Avoid</option></select><button aria-label={`Move ${item.name} earlier`} className="focus-ring min-h-11 min-w-11 rounded hover:bg-hover" disabled={index === 0} onClick={() => onMove(index, -1)} type="button">↑</button><button aria-label={`Move ${item.name} later`} className="focus-ring min-h-11 min-w-11 rounded hover:bg-hover" disabled={index === references.length - 1} onClick={() => onMove(index, 1)} type="button">↓</button><button aria-label={`Remove ${item.name}`} className="focus-ring min-h-11 min-w-11 rounded hover:bg-hover" onClick={() => onRemove(item.id)} type="button"><Trash2 aria-hidden="true" className="mx-auto h-4 w-4" /></button></li>)}</ul></>;
}

function DirectionsStage({ direction, onChange }: { direction: StudioDirectionId | null; onChange: (value: StudioDirectionId) => void }) { return <><StageTitle eyebrow="03 · Directions" title="Compare three distinct design directions" body="Choose one direction intentionally. Nothing is selected by default, and no direction can alter your source document." /><div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Creative directions">{directions.map((item, index) => <label className={'relative min-h-52 cursor-pointer rounded border p-4 transition-colors duration-150 ease-pro has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent forced-colors:outline forced-colors:outline-2 ' + (direction === item.id ? 'border-accent bg-accent-surface' : 'border-border bg-panel hover:bg-hover')} key={item.id}><input checked={direction === item.id} className="sr-only" name="creative-direction" onChange={() => onChange(item.id)} type="radio" value={item.id} /><span className="text-[11px] font-medium uppercase tracking-wide text-muted">Direction 0{index + 1}</span><span className="mt-8 block text-[16px] font-semibold text-primary">{item.name}</span><span className="mt-3 block text-[13px] leading-5 text-secondary">{item.summary}</span>{direction === item.id ? <Check aria-hidden="true" className="absolute right-3 top-3 h-5 w-5 text-accent-hover" /> : null}</label>)}</div></>;
}

function RefineStage({ selectedDirection, keep, change, avoid, onKeep, onChange, onAvoid, onSave, history }: { selectedDirection: { name: string } | null; keep: string; change: string; avoid: string; onKeep: (value: string) => void; onChange: (value: string) => void; onAvoid: (value: string) => void; onSave: () => void; history: string[] }) { return <><StageTitle eyebrow="04 · Refine" title="Make the critique specific" body={selectedDirection ? `Review “${selectedDirection.name}” with a concrete Keep, Change, and Avoid note.` : 'Choose a direction before recording a critique.'} /><div className="grid gap-4"><Field label="Keep" multiline onChange={onKeep} value={keep} /><Field label="Change" multiline onChange={onChange} value={change} /><Field label="Avoid" multiline onChange={onAvoid} value={avoid} /></div><button className="focus-ring mt-4 min-h-11 rounded border border-action-border bg-action px-4 text-[12px] font-semibold text-white hover:bg-action-hover" disabled={!selectedDirection} onClick={onSave} type="button">Save Review</button><section className="mt-6 rounded border border-border bg-panel p-4"><div className="flex items-center gap-2"><History aria-hidden="true" className="h-4 w-4 text-muted" /><h2 className="text-[13px] font-semibold text-primary">Version History</h2></div>{history.length ? <ol className="mt-3 space-y-2 text-[12px] text-secondary">{history.map((entry, index) => <li key={`${entry}-${index}`}>Review {history.length - index}: {entry}</li>)}</ol> : <p className="mt-3 text-[12px] text-secondary">No review version yet.</p>}</section></>;
}

function DeliverStage({ sourceAvailable, sourceStale, selectedDirection, activationReady, briefReady, canPublish, published, publicationPending, onRequestActivation, onPublish }: { sourceAvailable: boolean; sourceStale: boolean; selectedDirection: { name: string } | null; activationReady: boolean; briefReady: boolean; canPublish: boolean; published: boolean; publicationPending: boolean; onRequestActivation: () => void; onPublish: () => void }) { return <><StageTitle eyebrow="05 · Deliver" title="Publish only the chosen, current design" body="Publication is explicit and creates a new editable design. The existing source document is never silently changed." /><section className="rounded border border-border bg-panel p-4"><h2 className="text-[13px] font-semibold text-primary">Delivery Checklist</h2><ul className="mt-3 space-y-2 text-[12px] text-secondary"><CheckLine label="A complete brief is attached" ready={briefReady} /><CheckLine label="One of three directions is selected" ready={Boolean(selectedDirection)} /><CheckLine label="Source document is available" ready={sourceAvailable} /><CheckLine label="Source document is current" ready={!sourceStale} /><CheckLine label="One-use publication activation is ready" ready={activationReady} /></ul></section><section className="mt-4 rounded border border-border bg-panel p-4"><h2 className="text-[13px] font-semibold text-primary">Design Decision Record</h2><p className="mt-2 text-[12px] leading-5 text-secondary">Selected direction: {selectedDirection?.name ?? 'Not chosen'}. This local record binds the decision to the reviewed direction and current source state.</p></section>{sourceStale ? <p className="mt-4 rounded border border-warn-border bg-warn-surface p-3 text-[12px] text-primary">The source changed after this Studio session began. Review a current direction before requesting a new activation.</p> : null}<div aria-busy={publicationPending ? 'true' : undefined} className="mt-5 flex flex-wrap gap-2">{!activationReady ? <button className="focus-ring min-h-11 rounded border border-control px-4 text-[12px] font-semibold text-primary hover:bg-hover" disabled={sourceStale || !sourceAvailable} onClick={onRequestActivation} type="button">Request Publication Activation</button> : null}<button className="focus-ring min-h-11 rounded border border-action-border bg-action px-4 text-[12px] font-semibold text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50" disabled={!canPublish || publicationPending} onClick={onPublish} type="button"><FilePlus2 aria-hidden="true" className="mr-1 inline h-4 w-4" />{publicationPending ? 'Opening Editable Design…' : 'Open as New Editable Design'}</button></div>{published ? <p className="mt-3 text-[12px] text-primary">A new editable design is open. The source remains unchanged.</p> : null}</>;
}

function CheckLine({ label, ready }: { label: string; ready: boolean }) { return <li className="flex gap-2"><span aria-hidden="true" className={ready ? 'text-success' : 'text-muted'}>{ready ? '✓' : '○'}</span><span>{label}</span></li>; }
function StageTitle({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) { return <header className="mb-5"><p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted">{eyebrow}</p><h2 className="mt-1 text-xl font-semibold tracking-tight text-primary">{title}</h2><p className="mt-2 max-w-2xl text-[13px] leading-5 text-secondary">{body}</p></header>; }
