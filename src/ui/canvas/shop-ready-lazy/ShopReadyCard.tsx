import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { X, type LucideIcon } from 'lucide-react';

import { requestExportPreset } from '@/lib/export/quickPresets';
import type { ShopReadyStep } from '@/lib/layer/shopReadyPlan';
import { publishShopReadyOpen, useShopReadyPortReady, useShopReadyRequests } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';
import { useCutoutMending } from '@/ui/canvas/cutoutMendState';
import { NEXT_STEPS_STRIP_PORTAL_ID } from '@/ui/canvas/overlay/canvasCornerSeats';
import { cutoutDoubtLine } from '@/ui/canvas/overlay/cutoutDoubtLine';
import { ContactShadow } from '@/ui/icons/glyphs/layer';
import { MendAdd } from '@/ui/icons/glyphs/mend';
import { Lighten } from '@/ui/icons/glyphs/option';
import { CenterOnCanvas, DrawHorizon } from '@/ui/icons/glyphs/place';
import { ViewPhoto } from '@/ui/icons/glyphs/mask';
import { personCommands } from '@/ui/layout/menuBar/personCommands';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { BUTTON_PRIMARY } from '@/ui/primitives/buttonStyles';
import { SwitchFace } from '@/ui/primitives/Switch';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import { SHOP_READY_COPY as COPY } from './shopReadyCopy';
import { makeShopReady, mendShopReady, sessionStands, switchShopReady, type ShopReadySession, type ShopReadyView } from './shopReadyRun';

const STEPS: readonly (readonly [ShopReadyStep, LucideIcon])[] = [
  ['straighten', DrawHorizon], ['background', ViewPhoto], ['shadow', ContactShadow], ['light', Lighten], ['square', CenterOnCanvas],
];
/** Bottom right, on the view bar's own edge, where a square photo leaves the most room. */
const SEAT = 'pointer-events-auto absolute right-[calc(var(--editor-right-gutter,0px)+0.75rem)] bottom-[calc(3.5rem+var(--agent-canvas-reply-peek-inset,0px))] z-page';

/** Why a switch has nothing to do now, or null when it can be used. */
function idleReason(step: ShopReadyStep, { facts, shadowFits, switches }: ShopReadySession): string | null {
  if (step === 'straighten' && facts.turn === 0) return COPY.steps.straighten.none;
  if (step === 'background' && !facts.cutout) return COPY.steps.background.none;
  if (step === 'shadow' && !switches.background) return COPY.steps.shadow.none;
  if (step === 'shadow' && switches.shadow && !shadowFits) return COPY.shadowUnfit;
  return null;
}

/** The steps of Make Shop-Ready, each with a switch, for as long as they are the newest change to the photo. */
export function ShopReadyCard() {
  const requests = useShopReadyRequests();
  const portReady = useShopReadyPortReady();
  const [view, setView] = useState<ShopReadyView | null>(null);
  const [settled, setSettled] = useState(0);
  const held = useRef(new Map<string, ShopReadySession>());
  const answered = useRef(0);
  const latestRequests = useRef(requests);
  latestRequests.current = requests;
  const busy = useRef(false);
  const mending = useCutoutMending();
  const [portal, setPortal] = useState(() => document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID));

  useEffect(() => {
    if (!portal) setPortal(document.getElementById(NEXT_STEPS_STRIP_PORTAL_ID));
  }, [portal]);

  const show = useCallback((session: ShopReadySession | null) => {
    if (session) {
      held.current.set(session.documentId, session);
      if (held.current.size > 32) {
        const oldest = held.current.keys().next().value;
        if (oldest) held.current.delete(oldest);
      }
    }
    setView(session && { at: 'done', session });
  }, []);
  /** Runs a change of ours without the card taking it for somebody else's. */
  const work = useCallback(async (change: () => Promise<void> | void) => {
    busy.current = true;
    try { await change(); } finally {
      busy.current = false;
      if (latestRequests.current !== answered.current) setSettled((count) => count + 1);
    }
  }, []);

  useEffect(() => {
    if (requests === answered.current || busy.current || !portReady) return;
    answered.current = requests;
    if (useEditorStore.getState().hubOpen) return;
    // Asked for again on the same result: its card comes back, even after visiting another photo.
    const documentId = useEditorStore.getState().document?.id;
    const prior = documentId ? held.current.get(documentId) : undefined;
    if (prior?.command && sessionStands(prior)) { show(prior); return; }
    if (documentId) held.current.delete(documentId);
    void work(async () => { show(await makeShopReady(setView)); });
  }, [portReady, requests, settled, show, work]);

  const session = view?.at === 'done' ? view.session : null;
  useEffect(() => useEditorStore.subscribe(() => {
    if (!busy.current) setView((now) => (now?.at === 'done' && !sessionStands(now.session) ? null : now));
  }), []);
  const shown = view !== null && !mending;
  useEffect(() => { publishShopReadyOpen(shown); return () => publishShopReadyOpen(false); }, [shown]);

  if (!portal || !view || mending) return null;
  const flip = (step: ShopReadyStep) => {
    if (session) void work(() => { show(switchShopReady(session, { ...session.switches, [step]: !session.switches[step] })); });
  };
  const mend = () => { if (session) void work(() => mendShopReady(session, show)); };
  const exportForShop = () => {
    const document = useEditorStore.getState().document;
    if (document) requestExportPreset(document.id, 'shop');
    void personCommands.get().find(({ id }) => id === 'editor.file.export-as')?.run();
  };
  const doubted = session !== null && (session.doubt !== null || session.concern !== null);
  const line = !session ? (view.at === 'finding' ? COPY.finding : COPY.making)
    : !doubted ? null : session.doubt ? cutoutDoubtLine(session.doubt) : session.concern && COPY.concerns[session.concern];

  return createPortal(
    <section
      aria-label={COPY.title}
      className={SEAT + ' w-[208px] animate-pop-in rounded-floating border border-hairline bg-elevated p-2 text-[12px] text-primary shadow-floating motion-reduce:animate-none'}
      data-shop-ready-card={view.at}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setView(null); } }}
    >
      <header className="flex h-7 items-center gap-2 pl-1">
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold">{COPY.title}</h2>
        {session ? null : <BusyMark size={14} />}
        <TooltipIconButton disabled={!session} label={COPY.close} onClick={() => setView(null)} side="left" size="sm" tooltip={COPY.close}><X absoluteStrokeWidth size={14} strokeWidth={1.5} /></TooltipIconButton>
      </header>
      <p className={clsx('px-1 leading-4', line ? 'pb-1.5 pt-0.5' : 'sr-only', session ? 'text-primary' : 'text-secondary')} role="status">{line}</p>
      {STEPS.map(([step, Glyph]) => {
        const { detail, name } = COPY.steps[step];
        const reason = session && idleReason(step, session);
        const on = session !== null && !reason && session.switches[step];
        return (
          <div className="relative" key={step}>
            <Tooltip content={name} detail={reason ?? detail} side="left">
              <button
                aria-checked={on}
                aria-disabled={!session || reason !== null}
                className={clsx('focus-ring flex h-8 w-full items-center gap-2 rounded px-1 text-left transition-colors duration-150 ease-pro [@media(pointer:coarse)]:h-11',
                  session && !reason ? 'hover:bg-button-fill' : 'text-secondary')}
                onClick={() => { if (session && !reason) flip(step); }}
                role="switch"
                type="button"
              >
                <Glyph size={16} />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className={clsx('transition-opacity duration-150', (!session || reason) && 'opacity-40')}><SwitchFace on={on} /></span>
              </button>
            </Tooltip>
            {step === 'background' && on ? (
              <span className="absolute right-[42px] top-0.5">
                <TooltipIconButton label={COPY.mend} onClick={mend} side="left" size="sm" tooltip={COPY.mend}><MendAdd size={16} /></TooltipIconButton>
              </span>
            ) : null}
          </div>
        );
      })}
      <button className={clsx(BUTTON_PRIMARY, 'mt-2 w-full')} disabled={!session} onClick={doubted ? mend : exportForShop} type="button">
        {doubted ? COPY.mend : COPY.export}
      </button>
    </section>,
    portal,
  );
}
