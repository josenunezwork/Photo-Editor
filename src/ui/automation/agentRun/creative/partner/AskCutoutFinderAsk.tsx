import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ASK_MODEL_LINE_ROOM, dropSecondPress, ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { useObjectModelAsk, type ObjectModelAsk as ObjectModelAskModel } from '@/ui/projects/away/objectModelAsk';
import {
  clearAskCutoutFinder,
  declineAskCutoutFinderThisVisit,
  readAskCutoutFinderPrompt,
  setAskCutoutFinderDownloading,
  subscribeAskCutoutFinderPrompt,
  triggerAskCutoutFinderRerun,
} from './askCutoutFinderQuestion';

const QUESTION = (megabytes: number) => `A stronger finder can cut this out on your device. It is a one-time ${megabytes} MB download.`;
const DOWNLOADING = ({ loaded, total }: { readonly loaded: number; readonly total: number }) =>
  `Downloading the finder (${Math.round(total / 1_000_000)} MB, once)… ${Math.min(100, Math.floor((loaded / total) * 100))}%`;

/**
 * The one-time download question for Ask's cut-out finder, placed in the rail like `AskAreaFinderAsk`.
 * Downloading starts only on the person's press; when that download finishes, the wish they sent runs once by itself.
 * Progress and Cancel stay visible while downloading even if another wish or Discard clears the pending offer.
 */
export function AskCutoutFinderAsk({ photoKey, onAnswered }: {
  readonly photoKey: string;
  readonly onAnswered: () => void;
}) {
  const prompt = useSyncExternalStore(subscribeAskCutoutFinderPrompt, readAskCutoutFinderPrompt, () => null);
  const ask = useObjectModelAsk();
  const pressedKey = useRef<string | null>(null);
  const shownPhoto = useRef(photoKey);

  useEffect(() => {
    if (shownPhoto.current === photoKey) return;
    shownPhoto.current = photoKey;
    pressedKey.current = null;
    clearAskCutoutFinder();
  }, [photoKey]);

  const active = prompt !== null && `${prompt.documentId}:${prompt.revision}` === photoKey;
  useEffect(() => {
    if (!active || !prompt) pressedKey.current = null;
  }, [active, prompt]);

  useEffect(() => {
    setAskCutoutFinderDownloading(ask.state === 'downloading');
  }, [ask.state]);

  const ready = ask.state === 'on-device' || ask.state === 'allowed';
  useEffect(() => {
    if (!active || !prompt || !ready) return;
    if (pressedKey.current !== prompt.rerunKey) return;
    pressedKey.current = null;
    triggerAskCutoutFinderRerun(prompt);
  }, [active, prompt, ready]);

  const showDownloadProgress = ask.state === 'downloading';
  if (!showDownloadProgress && (!active || !prompt)) return null;
  if (ask.state !== 'ask' && ask.state !== 'downloading' && ask.state !== 'failed') return null;

  const wrapped: ObjectModelAskModel = {
    ...ask,
    download() {
      pressedKey.current = active && prompt ? prompt.rerunKey : null;
      setAskCutoutFinderDownloading(true);
      ask.download();
    },
    withdraw() {
      pressedKey.current = null;
      setAskCutoutFinderDownloading(false);
      ask.withdraw();
    },
  };

  return (
    <div className={ASK_MODEL_LINE_ROOM} data-ask-cutout-finder="true" onClickCapture={dropSecondPress}>
      <ObjectModelAsk
        ask={wrapped}
        question={QUESTION}
        downloading={DOWNLOADING}
        onNotNow={() => {
          declineAskCutoutFinderThisVisit();
          onAnswered();
        }}
        quiet
      />
    </div>
  );
}
