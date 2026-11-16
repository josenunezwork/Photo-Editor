import { useId, type RefObject } from 'react';
import { DIALOG_ACTION_HEIGHT_CLASS } from '@/ui/primitives/dialogLayout';
import { useVersionReviewPreviews } from './useVersionReviewPreviews';
import { VERSION_REVIEW_COPY as COPY, versionReviewPreviewMessage, versionReviewPreviewStatus } from './versionReviewCopy';
import type { VersionReviewBodyProps, VersionReviewPreview, VersionReviewSource } from './versionReviewModel';

const ACTION = 'focus-ring rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50 ' + DIALOG_ACTION_HEIGHT_CLASS;

function Preview({ label, source, preview, canvas, time }: {
  label: string; source: VersionReviewSource; preview: VersionReviewPreview;
  canvas: RefObject<HTMLCanvasElement>; time: string;
}) {
  const metadata = 'metadata' in preview ? preview.metadata : undefined;
  return <section className="min-w-0 rounded border border-border bg-panel-raised p-3">
    <h3 className="text-[12px] font-semibold text-primary">{label}</h3>
    <p className="mt-1 break-words text-[12px] text-primary">{source.title}</p>
    <p className="mt-1 break-words text-[11px] leading-4 text-secondary">{time}</p>
    <details className="mt-1 text-[11px] text-secondary"><summary className="focus-ring cursor-pointer">{COPY.details}</summary><p className="break-all">{COPY.snapshot(source.tileDocumentId)}</p></details>
    <p className="mt-1 text-[11px] text-secondary">{metadata ? COPY.metadata(metadata) : COPY.fidelity(source.fidelity)}</p>
    <div className="mt-3 flex h-56 min-w-0 items-center justify-center overflow-hidden rounded border border-border bg-canvas sm:h-[min(16rem,24vh)]"
      style={{ backgroundImage: 'conic-gradient(var(--checker-tint) 25%, transparent 0 50%, var(--checker-tint) 0 75%, transparent 0)', backgroundSize: '16px 16px' }}>
      <canvas aria-label={COPY.image(label, source.title, source.tileDocumentId, metadata)} className="max-h-full max-w-full object-contain"
        height={0} hidden={preview.status !== 'ready'} ref={canvas} role="img" width={0} />
      {preview.status !== 'ready' ? <p className="p-3 text-[12px] leading-5 text-on-canvas">{versionReviewPreviewMessage(preview)}</p> : null}
    </div>
  </section>;
}

/** The resident shell owns modal/focus lifetime; this first-use body owns local read/display only. */
export function ProjectVersionReviewDialog(props: VersionReviewBodyProps) {
  const chooserId = useId();
  const previews = useVersionReviewPreviews(props);
  return <div className="mt-3 min-w-0 space-y-3">
    <label className="block text-[12px] text-secondary" htmlFor={chooserId}>{COPY.choose}</label>
    <select className="focus-ring min-h-9 w-full min-w-0 rounded border border-control bg-input px-2 text-[12px] text-primary"
      id={chooserId} onChange={event => previews.choose(event.currentTarget.value)} value={previews.chosen.id}>
      {props.target.versions.map(version => <option key={version.id} value={version.id}>
        {version.description + ' · ' + COPY.fidelity(version.fidelity)}
      </option>)}
    </select>
    <p className="break-words text-[12px] text-primary">{previews.chosen.description}</p>
    <p className="text-[11px] leading-4 text-secondary">{COPY.fitted}</p>
    <div aria-busy={previews.busy} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      <Preview canvas={previews.headCanvas} label={COPY.head} preview={previews.head} source={props.target.head} time={COPY.added(props.target.addedAt)} />
      <Preview canvas={previews.versionCanvas} label={COPY.version} preview={previews.version} source={previews.chosen} time={COPY.saved(previews.chosen.savedAt)} />
    </div>
    <p aria-atomic="true" className="sr-only" role="status">
      {previews.chosen.description + ' · ' + versionReviewPreviewStatus(COPY.head, previews.head) + ' · ' + versionReviewPreviewStatus(COPY.version, previews.version)}
    </p>
    <p className="text-[11px] leading-4 text-secondary">{COPY.actionNotice}</p>
    <div className="flex flex-wrap gap-2">
      <button className={ACTION} disabled={previews.busy} onClick={() => props.openCopy(previews.chosen.id)} type="button">{COPY.open}</button>
      <button className={ACTION} disabled={previews.busy} onClick={() => props.restore(previews.chosen.id)} type="button">{COPY.restore}</button>
    </div>
  </div>;
}
