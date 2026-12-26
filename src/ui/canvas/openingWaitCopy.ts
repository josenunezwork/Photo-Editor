import { APP_SHORT_NAME } from '@/lib/brand';
import type { OpeningProblem, OpeningStep } from '@/lib/platform/openingWait';

/** The name of the browser asking, as its own window says it; both ship the same question. */
function browserName(): string {
  const agent = globalThis.navigator?.userAgent ?? '';
  return /\bEdg\//.test(agent) ? 'Edge' : /\bChrome\//.test(agent) ? 'Chrome' : 'Your browser';
}

const MAX_SHOWN_NAME_POINTS = 60;

/** Middle-truncates very long file names so the wait card stays compact while keeping the extension visible. */
function compactFileName(name: string): string {
  const points = Array.from(name);
  if (points.length <= MAX_SHOWN_NAME_POINTS) return name;
  return `${points.slice(0, 32).join('')}…${points.slice(-24).join('')}`;
}

/** An empty name still reads as a sentence. */
const named = (name: string): string => name ? `“${compactFileName(name)}”` : 'this photo';

export const OPENING_WAIT_COPY = Object.freeze({
  region: 'Opening',
  step: (step: OpeningStep, name: string): string => {
    switch (step) {
      case 'asking-read': return `${browserName()} is asking whether ${APP_SHORT_NAME} may open ${named(name)}. Answer in the browser’s own window.`;
      case 'asking-write': return `${browserName()} is asking whether ${APP_SHORT_NAME} may save to ${named(name)}. Answer in the browser’s own window.`;
      case 'reading': return `Still reading ${named(name)}. A network drive or a cloud folder can take longer.`;
      case 'queued': return `${name ? named(name) : 'This photo'} is waiting for other ${APP_SHORT_NAME} work to finish, here or in another tab.`;
      case 'opening': return `Still opening ${named(name)}. Large files take longer.`;
    }
  },
  problem: (kind: OpeningProblem, name: string): string => {
    switch (kind) {
      case 'refused': return `${APP_SHORT_NAME} was not allowed to open ${named(name)}.`;
      case 'missing': return `${name ? named(name) : 'This photo'} is no longer where it was. It may have been moved, renamed or deleted.`;
      case 'unreadable': return `${name ? named(name) : 'This photo'} could not be read.`;
    }
  },
  again: (kind: OpeningProblem): string => kind === 'refused' ? 'Ask Again' : 'Try Again',
  kept: 'Open Last Kept Copy',
  choose: 'Choose File…',
  cancel: 'Cancel',
});
