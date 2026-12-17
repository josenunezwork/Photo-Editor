import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';

/** Words for the one line under the Ask box that says where a request will run, how long it takes and what it can cost. */
export const ASK_ROUTE_LINE_COPY = Object.freeze({
  onDevice: 'On this device · a few seconds',
  engine: (minutes: number | null): string => minutes === null
    ? 'Image engine · usually a few minutes'
    : `Image engine · about ${minutes <= 1 ? 'a minute' : `${minutes.toString()} minutes`}`,
  /** Display only: the person's own per-request image cap, never a price this app invented. */
  upTo: (micros: number): string => ` · up to ${generalImageMoney(micros)} in image generation`,
});
