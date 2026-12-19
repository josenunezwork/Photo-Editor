import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import { countNoun } from '@/lib/shell/copyFormat';

/*
 * The project page's one line about a group sent to the image engine. It points at Ask, where the approval is; no
 * sentence here asks for or gives one.
 */

const DAY_MONTH = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** "17 Dec", with the year once the send is from an earlier year; null when the record holds no usable time. */
export function groupEngineSendDate(at: number, now: number = Date.now()): string | null {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return null;
  return (date.getFullYear() === new Date(now).getFullYear() ? DAY_MONTH : DAY_MONTH_YEAR).format(date);
}

export const GROUP_ENGINE_BOARD_COPY = Object.freeze({
  waiting: (count: number) => `${countNoun(count, 'photo')} ${count === 1 ? 'waits' : 'wait'} in Ask for your word.`,
  /** Only the first is out: the line never says the engine has more than the photos that went. */
  firstWorking: (count: number, sent: number) => {
    const which = count === 1 ? 'the photo' : `the first of ${count.toString()}`;
    return sent > 0 ? `The image engine is working on ${which}` : `Sending ${which} to the image engine`;
  },
  restWorking: (sent: number, count: number, back: number) =>
    `Sent ${sent.toString()} of ${count.toString()} to the image engine · ${back.toString()} back`,
  firstBack: (count: number) => `The first of ${count.toString()} is back. ${count === 2 ? 'The other one waits' : 'The rest wait'} for your word in Ask.`,
  made: (back: number) => `Made by the image engine · ${back.toString()}, ${back === 1 ? 'open it' : 'open each'} to keep`,
  stopped: (back: number, count: number) => `The image engine stopped · ${back.toString()} of ${count.toString()} back`,
  /** The stored spent row counts unconfirmed calls so the record is never too low; the wording says so. */
  lastSend: (count: number, when: string | null, spentMicros: number | null) => [
    `Sent ${countNoun(count, 'photo')} to the image engine${when === null ? '' : ` on ${when}`}`,
    ...(spentMicros === null ? [] : [`up to ${formatGeneralImageMoney(spentMicros)} spent (may include charges not yet confirmed)`]),
  ].join(' · '),
  openAsk: 'Open Ask',
  openFirst: 'Open the First',
  /** The card's own Stop words for the same phase: Stop while the first photo is out, Stop the Rest after. */
  stop: 'Stop',
  stopRest: 'Stop the Rest',
});
