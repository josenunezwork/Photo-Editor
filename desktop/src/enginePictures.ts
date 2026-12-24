// Asks the running engine what it makes pictures with, for the Power screen. The shell only passes the answer on: what it
// saved, handed over or found on the disk says nothing sure about an engine that decides for itself.

import { ENGINE_PICTURES_QUESTION, parsePicturesReport, type DesktopPicturesInUse } from '../../src/lib/platform/host/desktopBridgeContract';

/** The engine itself answers `checking` after a second, so a longer silence is an engine still starting or too busy to say. */
const ANSWER_TIMEOUT_MS = 3_000;

/** The message channel between the app and the utility process it started. */
export interface EngineChannel {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  off(event: 'message', listener: (message: unknown) => void): unknown;
}

let lastId = 0;

/** `unknown` for an engine without the channel (a developer's own, started from a folder) or an answer that cannot be read. */
export function askEnginePictures(engine: EngineChannel | null, timeoutMs = ANSWER_TIMEOUT_MS): Promise<DesktopPicturesInUse> {
  if (engine === null) return Promise.resolve('unknown');
  const id = lastId += 1;
  return new Promise(resolve => {
    const done = (answer: DesktopPicturesInUse) => { clearTimeout(timer); engine.off('message', onMessage); resolve(answer); };
    const onMessage = (message: unknown) => {
      const { answer, id: of, pictures } = (typeof message === 'object' && message !== null ? message : {}) as { answer?: unknown; id?: unknown; pictures?: unknown };
      if (answer === ENGINE_PICTURES_QUESTION && of === id) done(parsePicturesReport(pictures) ?? 'unknown');
    };
    const timer = setTimeout(() => { done('checking'); }, timeoutMs);
    engine.on('message', onMessage);
    try { engine.postMessage({ ask: ENGINE_PICTURES_QUESTION, id }); } catch { done('checking'); }
  });
}
