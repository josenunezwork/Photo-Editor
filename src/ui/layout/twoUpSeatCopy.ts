import { WAITING_COPY } from '@/ui/primitives/waitingCopy';

/** What the seat says before the pane's own words have loaded. */
export const TWO_UP_SEAT_COPY = {
  name: 'Two Up',
  opening: 'Opening Two Up…',
  openingLong: WAITING_COPY.longLoad('Two Up'),
  close: 'Close Two Up',
} as const;
