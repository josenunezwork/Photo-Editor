import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { askStarterAvailableInArea, withAskStarterPlainUrl } from '@/ui/automation/agentRun/creative/partner/AskStartingPoints';
import { ASK_MORE_MOODS, ASK_STARTERS, ASK_SUBJECT_STARTERS, type AskStarter } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { AskStarterSubjectStatus, AskStarterThumbnailsView } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { askJobThumbnailStarters } from '@/ui/automation/agentRun/creative/partner/askJobRows';
import { askStarterModelKey } from '@/ui/canvas/agent/partner/askStarterThumbnails';
import type { AskPhotoFacts } from '@/ui/canvas/agent/partner/askPhotoFacts';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';

export interface UseAskStarterThumbnailsInput {
  readonly active: boolean;
  readonly startersVisible: boolean;
  readonly area: boolean;
  readonly subjectBackgroundEligible?: boolean;
  readonly measuredEnhance: CreativeAssignmentGraphV1 | null;
  readonly session: CreativePartnerCanvasSessionV1 | null;
  /**
   * Render for the job list instead of the starting-points grid: Clean up, one look and the two background jobs, and
   * the other looks only while the filmstrip is open (`onMoreMoodsOpenChange`). Three renders on arrival, not twelve.
   */
  readonly jobRows?: boolean;
}

interface CachedStarterThumbnails {
  contentKey: string;
  documentId: string;
  enhanceSignature: string;
  plainUrl: string | null;
  looks: Record<string, string | null>;
  ranked?: readonly string[];
  subjectStatus?: AskStarterSubjectStatus;
  facts?: AskPhotoFacts;
}

const SAME_DOCUMENT_EDIT_DEBOUNCE_MS = 60;
const INCOMPLETE_RETRY_MS = 160;
const MAX_INCOMPLETE_RETRIES = 6;
/** A photo whose starters have not reported yet: the grid holds unlabelled tiles instead of guessing an order. */
const PENDING_VIEW: AskStarterThumbnailsView = Object.freeze({ plainUrl: null, looks: Object.freeze({}) });

function starterView(entry: Readonly<Pick<CachedStarterThumbnails, 'plainUrl' | 'looks' | 'ranked' | 'subjectStatus' | 'facts'>>): AskStarterThumbnailsView {
  return {
    plainUrl: entry.plainUrl,
    looks: withAskStarterPlainUrl({ ...entry.looks }, entry.plainUrl),
    ranked: entry.ranked,
    subjectStatus: entry.subjectStatus,
    ...(entry.facts ? { facts: entry.facts } : {}),
  };
}

export function useAskStarterThumbnails({
  active,
  startersVisible,
  area,
  subjectBackgroundEligible = false,
  measuredEnhance,
  session,
  jobRows = false,
}: UseAskStarterThumbnailsInput): Readonly<{
  starterThumbnails: AskStarterThumbnailsView | null;
  onMoreMoodsOpenChange: (open: boolean) => void;
}> {
  const [moreMoodsOpen, setMoreMoodsOpen] = useState(false);
  const [rendered, setRendered] = useState<Readonly<{ documentId: string; view: AskStarterThumbnailsView }> | null>(null);
  const cacheRef = useRef<CachedStarterThumbnails | null>(null);

  // Visual-only store selectors keep pan, zoom, tool, layer-selection and rename ticks at zero re-renders.
  const documentId = useEditorStore(state => state.document?.id ?? null);
  // Keyed on the document held through a Properties slider drag: serialising the model on every tick cost a re-render
  // of the whole Ask host per pointer move, and a preview tick is not a photo the starters should re-render for.
  const heldDocument = useDocumentExceptEffectPreview();
  const modelKey = useMemo(() => (heldDocument ? askStarterModelKey(heldDocument) : null), [heldDocument]);
  const historyTop = useEditorStore(state => state.history.undoStack.at(-1) ?? null);
  const redoTop = useEditorStore(state => state.history.redoStack.at(-1) ?? null);
  const replacementEpoch = useEditorStore(state => state.documentReplacementEpoch);
  const resourceBridge = useEditorStore(state => state.resourceBridge);
  const seenBridgeRef = useRef(resourceBridge !== null);
  if (resourceBridge !== null) seenBridgeRef.current = true;
  // A batch made stale by a drag is retried when the draft settles: Escape restores the exact held document, so no key
  // above changes, and starters never render from a mid-drag document.
  const drafting = useEditorStore(state => state.effectDraft !== null);

  useEffect(() => {
    if (!startersVisible) {
      setMoreMoodsOpen(false);
    }
  }, [startersVisible]);

  useEffect(() => {
    if (documentId === null) {
      cacheRef.current = null;
      setRendered(null);
    }
  }, [documentId]);

  const enhanceSignature = useMemo(
    () => JSON.stringify(measuredEnhance?.operations ?? null),
    [measuredEnhance],
  );

  const enhanceInArea = askStarterAvailableInArea(ASK_STARTERS[0]!, measuredEnhance);
  const jobThumbnails = useMemo(
    () => (jobRows ? askJobThumbnailStarters({ area, looksOpen: moreMoodsOpen, cleanUpInArea: enhanceInArea }) : null),
    [jobRows, area, moreMoodsOpen, enhanceInArea],
  );
  const wantedStarters = useMemo(() => {
    if (jobThumbnails) return jobThumbnails.starters;
    const available = (starter: AskStarter) => !area || (starter.id === 'enhance' ? enhanceInArea : askStarterAvailableInArea(starter));
    const visible = ASK_STARTERS.filter(available);
    if (!moreMoodsOpen) return visible;
    return [...visible, ...ASK_MORE_MOODS.filter(available)];
  }, [area, enhanceInArea, moreMoodsOpen, jobThumbnails]);
  const subjectStarters = useMemo(
    () => (!area && subjectBackgroundEligible ? jobThumbnails?.subjectStarters ?? ASK_SUBJECT_STARTERS : []),
    [area, subjectBackgroundEligible, jobThumbnails],
  );

  useEffect(() => {
    if (!active || !startersVisible || drafting || !documentId || !modelKey || !session?.renderStarterThumbnails || (seenBridgeRef.current && !resourceBridge)) {
      return undefined;
    }

    const liveKey = session.peekStarterThumbnailKey?.() ?? modelKey;
    const cached = cacheRef.current;
    const sameContent = cached !== null && cached.contentKey === liveKey && cached.documentId === documentId;

    if (sameContent) {
      setRendered(previous => {
        if (
          previous?.documentId === documentId
          && previous.view.ranked === cached.ranked
          && previous.view.plainUrl === cached.plainUrl
          && previous.view.subjectStatus === cached.subjectStatus
          && previous.view.facts === cached.facts
          && Object.keys(previous.view.looks).length === Object.keys(cached.looks).length
          && Object.entries(cached.looks).every(([key, value]) => previous.view.looks[key] === value)
        ) {
          return previous;
        }
        return { documentId, view: starterView(cached) };
      });
    }

    const startersToRender = sameContent
      ? wantedStarters.filter(starter => {
          if (starter.text === ASK_STARTERS[0]!.text && cached.enhanceSignature !== enhanceSignature) return true;
          return !(starter.text in cached.looks);
        })
      : wantedStarters;
    const subjectStartersToRender = sameContent
      ? subjectStarters.filter(starter => !(starter.text in cached.looks))
      : subjectStarters;

    if (startersToRender.length === 0 && subjectStartersToRender.length === 0) {
      return undefined;
    }

    const abort = new AbortController();
    const sameDocumentEdit = !sameContent && cached?.documentId === documentId;
    let retryTimer = 0;
    let retries = 0;
    const startBatch = () => {
      if (abort.signal.aborted) return;
      const resolvedKey = session.peekStarterThumbnailKey?.() ?? liveKey;
      let entry = cacheRef.current;
      if (!entry || entry.contentKey !== resolvedKey || entry.documentId !== documentId) {
        // After an edit to the same photo, its previous thumbnail and ranking stand in until the new ones arrive, so
        // the labelled tiles stay mounted in place (focus and hover survive) and the new looks wipe in over them.
        const previous = entry?.documentId === documentId ? entry : null;
        entry = {
          contentKey: resolvedKey,
          documentId,
          enhanceSignature,
          plainUrl: previous?.plainUrl ?? null,
          looks: {},
          ...(previous?.ranked ? { ranked: previous.ranked } : {}),
          ...(previous?.facts ? { facts: previous.facts } : {}),
        };
        cacheRef.current = entry;
        const fresh = entry;
        setRendered({ documentId, view: starterView(fresh) });
      } else {
        entry.enhanceSignature = enhanceSignature;
      }

      let flushQueued = false;
      const flush = () => {
        flushQueued = false;
        if (abort.signal.aborted || cacheRef.current !== entry) return;
        setRendered({ documentId, view: starterView(entry) });
      };
      const scheduleFlush = () => {
        if (flushQueued) return;
        flushQueued = true;
        queueMicrotask(flush);
      };

      const dpr = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;

      const batch = session.renderStarterThumbnails?.({
        starters: wantedStarters,
        ...(subjectStarters.length > 0 ? { subjectStarters } : {}),
        dpr,
        signal: abort.signal,
        onPlain: plainUrl => {
          if (abort.signal.aborted || cacheRef.current !== entry) return;
          entry.contentKey = session.peekStarterThumbnailKey?.() ?? entry.contentKey;
          if (entry.plainUrl === plainUrl) return;
          entry.plainUrl = plainUrl;
          scheduleFlush();
        },
        onFacts: facts => {
          if (abort.signal.aborted || cacheRef.current !== entry) return;
          entry.facts = facts;
          scheduleFlush();
        },
        onRanked: texts => {
          if (abort.signal.aborted || cacheRef.current !== entry) return;
          entry.ranked = texts;
          scheduleFlush();
        },
        onSubjectStatus: status => {
          if (abort.signal.aborted || cacheRef.current !== entry) return;
          if (entry.subjectStatus === status) return;
          entry.subjectStatus = status;
          scheduleFlush();
        },
        onLook: (starterText, url) => {
          if (abort.signal.aborted || cacheRef.current !== entry) return;
          entry.looks[starterText] = url;
          scheduleFlush();
        },
      });
      // A full-resolution upload or tab-texture paging can abort a batch mid-flight without changing any store field:
      // retry until the visible starters have reported or retries run out.
      void Promise.resolve(batch).then(() => {
        if (abort.signal.aborted || cacheRef.current !== entry) return;
        const missing = entry.plainUrl === null || wantedStarters.some(starter => !(starter.text in entry.looks));
        if (!missing || retries >= MAX_INCOMPLETE_RETRIES) return;
        retries += 1;
        retryTimer = window.setTimeout(startBatch, Math.min(2000, INCOMPLETE_RETRY_MS * 2 ** (retries - 1)));
      }, () => undefined);
    };

    if (!sameDocumentEdit) {
      startBatch();
      return () => {
        window.clearTimeout(retryTimer);
        abort.abort();
      };
    }

    const timer = window.setTimeout(startBatch, SAME_DOCUMENT_EDIT_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
      abort.abort();
    };
  }, [
    active,
    startersVisible,
    drafting,
    documentId,
    modelKey,
    historyTop,
    redoTop,
    replacementEpoch,
    resourceBridge,
    session,
    wantedStarters,
    subjectStarters,
    enhanceSignature,
  ]);

  const onMoreMoodsOpenChange = useCallback((open: boolean) => {
    setMoreMoodsOpen(open);
  }, []);

  // The same conditions the render effect starts a batch under: otherwise the grid would hold unlabelled tiles for a
  // ranking that is not coming.
  const rendering = active && startersVisible && !drafting && documentId !== null && modelKey !== null
    && Boolean(session?.renderStarterThumbnails) && (!seenBridgeRef.current || resourceBridge !== null);
  const starterThumbnails = rendered && rendered.documentId === documentId ? rendered.view : rendering ? PENDING_VIEW : null;
  return { starterThumbnails, onMoreMoodsOpenChange };
}
