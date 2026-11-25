import { AlertCircle, AlertTriangle, CheckCircle2, Clock3, MapPin } from 'lucide-react';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Doubt, LayerProgram, NormRect, Verdict } from '@/lib/automation/generalImage/layerProgramTypes';

export interface GeneralImageLayerProgramPanelProps {
  readonly program: LayerProgram | null | undefined;
  readonly verdict: Verdict | null | undefined;
  readonly checking?: boolean;
  readonly onFocusDoubtBox?: (box: NormRect, doubt: Doubt) => void;
}

function verdictBanner(verdict: Verdict | null | undefined, checking: boolean | undefined) {
  if (checking && !verdict) {
    return { label: COPY.verdictChecking, tone: 'text-secondary', Icon: Clock3, state: 'checking' };
  }
  switch (verdict?.state) {
    case 'clean':
      return { label: COPY.verdictClean, tone: 'text-success', Icon: CheckCircle2, state: 'clean' };
    case 'look':
      return { label: COPY.verdictLook, tone: 'text-warn', Icon: AlertTriangle, state: 'look' };
    case 'partial':
      return { label: COPY.verdictPartial, tone: 'text-danger', Icon: AlertCircle, state: 'partial' };
    default:
      return { label: COPY.verdictChecking, tone: 'text-secondary', Icon: Clock3, state: 'pending' };
  }
}

function intentRowStatus(
  layerId: string,
  verdict: Verdict | null | undefined,
  doubtsByLayer: ReadonlyMap<string, readonly Doubt[]>,
  checking: boolean | undefined,
) {
  const layerDoubts = doubtsByLayer.get(layerId) ?? [];
  if (layerDoubts.length > 0) {
    const hasGating = layerDoubts.some(d => d.gating);
    if (verdict?.state === 'partial' && hasGating) {
      return { label: COPY.intentCannotMeet, tone: 'text-danger', Icon: AlertCircle, key: 'cannot-meet' };
    }
    return { label: COPY.intentNeedsLook, tone: 'text-warn', Icon: AlertTriangle, key: 'look' };
  }
  if (verdict) {
    return { label: COPY.intentDone, tone: 'text-success', Icon: CheckCircle2, key: 'done' };
  }
  if (checking) {
    return { label: COPY.intentChecking, tone: 'text-secondary', Icon: Clock3, key: 'checking' };
  }
  return { label: COPY.intentPending, tone: 'text-muted', Icon: Clock3, key: 'pending' };
}

/**
 * Displays the active edit's plain-language intent list, verdict banner, and pinned doubts
 * inside the Ask panel without exposing internal engine nouns.
 */
export function GeneralImageLayerProgramPanel({
  program,
  verdict,
  checking,
  onFocusDoubtBox,
}: GeneralImageLayerProgramPanelProps) {
  if (!program || (program.intent.length === 0 && (!verdict || verdict.doubts.length === 0))) return null;

  const doubts = verdict?.doubts ?? [];
  const doubtsByLayer = new Map<string, Doubt[]>();
  for (const doubt of doubts) {
    const list = doubtsByLayer.get(doubt.layerId) ?? [];
    list.push(doubt);
    doubtsByLayer.set(doubt.layerId, list);
  }

  const banner = verdictBanner(verdict, checking);
  const BannerIcon = banner.Icon;

  return (
    <section
      data-general-image-layer-program-panel="true"
      data-general-image-verdict-state={banner.state}
      aria-label={COPY.planTitle}
      className="grid gap-2 rounded border border-border bg-panel-raised p-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[12px] font-medium text-primary">{COPY.planTitle}</h4>
        <span
          data-general-image-verdict-badge={banner.state}
          className={`inline-flex items-center gap-1 text-[11px] font-medium ${banner.tone}`}
        >
          <BannerIcon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span>{banner.label}</span>
        </span>
      </div>

      {program.intent.length > 0 ? (
        <ul className="grid gap-1.5">
          {program.intent.map(item => {
            const status = intentRowStatus(item.layerId, verdict, doubtsByLayer, checking);
            const StatusIcon = status.Icon;
            return (
              <li
                key={item.id}
                data-general-image-intent-id={item.id}
                data-general-image-intent-status={status.key}
                className="grid grid-cols-[auto_1fr] items-start gap-x-2"
              >
                <StatusIcon aria-hidden="true" className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${status.tone}`} />
                <div className="min-w-0">
                  <span className="break-words text-[12px] leading-4 text-primary">{item.say}</span>
                  <span className="ml-1.5 text-[11px] text-secondary">{status.label}</span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {doubts.length > 0 ? (
        <div
          data-general-image-doubts-list="true"
          className="grid gap-1.5 border-t border-border pt-2"
        >
          <p className="text-[11px] font-medium text-secondary">{COPY.doubtsHeading}</p>
          <ul className="grid gap-1.5">
            {doubts.map((doubt, index) => (
              <li
                key={`${doubt.layerId}:${doubt.primitive}:${index}`}
                data-general-image-doubt-item="true"
                data-general-image-doubt-gating={doubt.gating ? 'true' : 'false'}
                className="flex items-start justify-between gap-2 text-[12px] leading-4 text-primary"
              >
                <span className="min-w-0 flex-1 break-words">{doubt.note}</span>
                {doubt.box && onFocusDoubtBox ? (
                  <button
                    type="button"
                    data-general-image-doubt-box-button="true"
                    aria-label={`${COPY.doubtLocationCue(index + 1)}: ${doubt.note}`}
                    onClick={() => onFocusDoubtBox(doubt.box!, doubt)}
                    className="focus-ring inline-flex shrink-0 items-center gap-1 rounded border border-border bg-panel px-2 py-0.5 text-[11px] text-secondary hover:text-primary"
                  >
                    <MapPin aria-hidden="true" className="h-3 w-3 shrink-0" />
                    <span>{COPY.doubtLocationCue(index + 1)}</span>
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
