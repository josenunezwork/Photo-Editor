import { useEffect, useRef, useState } from 'react';
import { canRunBrowserSimplerCutout, isMacComputerBrowser, MAC_APP_URL } from '@/lib/shell/macAppLink';
import { BUTTON_GHOST_WRAPPING, RESERVE_LABEL } from '@/ui/primitives/buttonStyles';
import { objectModelMegabytes, objectModelOnDevice } from '@/ui/projects/away/objectModelAsk';
import { ASK_CONTROL_CLASS, ASK_PRIMARY_CLASS } from './askCopy';
import { ASK_CHIP_CLASS } from './askConversationStyle';
import type { WebAskRefusal, WebAskRefusalReason, WebAskSimplerCutout, WebAskSupportedPart } from './webAskRefusal';

const COPIED_RESET_MS = 1500;

export const ASK_WEB_REFUSAL_COPY = Object.freeze({
  getMacApp: 'Get the Mac App',
  useSimplerCutout: 'Use Simpler Cut-Out',
  simplerEdges: 'Simpler cut-out edges can be rougher.',
  simplerEdgesWithDownload: (megabytes: number) =>
    `Simpler cut-out edges can be rougher, and the first run downloads a ${megabytes} MB model on this device.`,
  copyWish: 'Copy Wish',
  copied: 'Copied',
  copyFailed: 'Couldn’t Copy',
  editByHand: 'Edit by Hand',
  partLead: 'What works here:',
  partGroup: 'What works here',
  macSecond: 'Ask in the Mac app can do this.',
  missingMacSecond: 'Ask in the Mac app can do it today.',
  nonMacSecond: 'It needs a Mac with an Apple chip and macOS 15 or later.',
  missingNonMacSecond: 'Ask in the Mac app can do it today, on a Mac with an Apple chip and macOS 15 or later.',
  firstByReason: Object.freeze<Record<WebAskRefusalReason, string>>({
    cutout: 'Cutting this out cleanly needs the Mac app.',
    'remove-and-fill': 'Taking something away and filling it cleanly needs the Mac app.',
    'find-by-name': 'Finding a thing by its name cleanly needs the Mac app.',
    'missing-road': 'Ask in the browser cannot run this job yet.',
  }),
});

export function webAskRefusalSentence(refusal: Pick<WebAskRefusal, 'reason'>, isMac: boolean = isMacComputerBrowser()): string {
  const first = ASK_WEB_REFUSAL_COPY.firstByReason[refusal.reason];
  const second = refusal.reason === 'missing-road'
    ? (isMac ? ASK_WEB_REFUSAL_COPY.missingMacSecond : ASK_WEB_REFUSAL_COPY.missingNonMacSecond)
    : (isMac ? ASK_WEB_REFUSAL_COPY.macSecond : ASK_WEB_REFUSAL_COPY.nonMacSecond);
  return `${first} ${second}`;
}

export interface AskWebRefusalProps {
  readonly refusal: WebAskRefusal;
  readonly onRunPart?: (part: WebAskSupportedPart) => void;
  readonly onUseSimplerCutout?: (action: WebAskSimplerCutout, needsModelDownload: boolean) => void;
  readonly onShowEditorPanels?: () => void;
  /** Override for deterministic rendering and tests; defaults to `isMacComputerBrowser()`. */
  readonly isMacBrowser?: boolean;
  /** Override for deterministic rendering and tests; defaults to `canRunBrowserSimplerCutout()`. */
  readonly canUseSimplerCutout?: boolean;
  /** Override for deterministic rendering and tests; defaults to checking local cache without fetching. */
  readonly cutoutModelOnDevice?: boolean;
}

/**
 * Ask's honest refusal in the web browser, in the same seat, type, colors and buttons as Ask's other replies.
 * Nothing is sent, spent or changed; the wish stays in the box so it can be copied into the Mac app.
 */
export function AskWebRefusal({
  refusal,
  onRunPart,
  onUseSimplerCutout,
  onShowEditorPanels,
  isMacBrowser,
  canUseSimplerCutout,
  cutoutModelOnDevice,
}: AskWebRefusalProps) {
  const isMac = isMacBrowser ?? isMacComputerBrowser();
  const sentence = webAskRefusalSentence(refusal, isMac);
  const simplerAction = refusal.reason === 'cutout' ? refusal.simplerCutout ?? null : null;
  const showSimpler = simplerAction !== null && Boolean(onUseSimplerCutout) && (canUseSimplerCutout ?? canRunBrowserSimplerCutout());
  const [cachedModel, setCachedModel] = useState<boolean | null>(cutoutModelOnDevice ?? null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (cutoutModelOnDevice !== undefined) {
      setCachedModel(cutoutModelOnDevice);
      return;
    }
    if (!showSimpler || simplerAction?.kind !== 'photo') {
      setCachedModel(null);
      return;
    }
    let live = true;
    void objectModelOnDevice().then(here => { if (live) setCachedModel(here); });
    return () => { live = false; };
  }, [cutoutModelOnDevice, showSimpler, simplerAction?.kind]);

  useEffect(() => {
    setCopyState('idle');
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, [refusal.wish, refusal.reason]);

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const needsModelDownload = showSimpler && simplerAction?.kind === 'photo' && cachedModel !== true;
  const simplerNote = needsModelDownload
    ? ASK_WEB_REFUSAL_COPY.simplerEdgesWithDownload(objectModelMegabytes())
    : ASK_WEB_REFUSAL_COPY.simplerEdges;

  const copyWish = () => {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) {
      setCopyState('failed');
      return;
    }
    void clipboard.writeText(refusal.wish).then(() => {
      setCopyState('copied');
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setCopyState('idle');
      }, COPIED_RESET_MS);
    }, () => {
      setCopyState('failed');
    });
  };

  return (
    <div data-ask-web-refusal={refusal.reason} className="grid min-w-0 basis-full gap-2">
      <p data-ask-reply="true" data-ask-reply-kind="hint" className="min-w-0 max-w-full break-words text-[13px] leading-5 text-primary">
        {sentence}
      </p>
      {showSimpler ? (
        <p data-ask-web-refusal-simpler-note="true" className="min-w-0 max-w-full break-words text-[12px] leading-5 text-secondary">
          {simplerNote}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {isMac ? (
          <a
            href={MAC_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-ask-web-refusal-mac="true"
            className={`${ASK_PRIMARY_CLASS} w-fit no-underline`}
          >
            {ASK_WEB_REFUSAL_COPY.getMacApp}
          </a>
        ) : null}
        {showSimpler ? (
          <button
            type="button"
            data-ask-web-refusal-simpler="true"
            className={isMac ? ASK_CONTROL_CLASS : ASK_PRIMARY_CLASS}
            onClick={() => onUseSimplerCutout!(simplerAction!, needsModelDownload)}
          >
            {ASK_WEB_REFUSAL_COPY.useSimplerCutout}
          </button>
        ) : null}
        <button
          type="button"
          data-ask-web-refusal-copy="true"
          className={ASK_CONTROL_CLASS}
          onClick={copyWish}
        >
          <span className={RESERVE_LABEL} data-reserve={ASK_WEB_REFUSAL_COPY.copyWish}>
            {copyState === 'copied'
              ? ASK_WEB_REFUSAL_COPY.copied
              : copyState === 'failed'
                ? ASK_WEB_REFUSAL_COPY.copyFailed
                : ASK_WEB_REFUSAL_COPY.copyWish}
          </span>
        </button>
        {onShowEditorPanels ? (
          <button
            type="button"
            data-ask-web-refusal-hand="true"
            className={BUTTON_GHOST_WRAPPING}
            onClick={onShowEditorPanels}
          >
            {ASK_WEB_REFUSAL_COPY.editByHand}
          </button>
        ) : null}
      </div>
      {refusal.part && onRunPart ? (
        <div className="grid gap-1">
          <p className="text-[12px] leading-5 text-secondary">{ASK_WEB_REFUSAL_COPY.partLead}</p>
          <div role="group" aria-label={ASK_WEB_REFUSAL_COPY.partGroup} className="flex flex-wrap gap-2">
            <button
              type="button"
              data-ask-web-refusal-part="true"
              className={ASK_CHIP_CLASS}
              onClick={() => onRunPart(refusal.part!)}
            >
              {refusal.part.label}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
