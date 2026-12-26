/**
 * Dedicated background worker for heavy calendar pixel tasks (focal-point
 * analysis on 24 MP camera photos, linear-light page compositing, and real
 * print-bleed framing) so the editor window never stalls.
 */

import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

import { addBleedToPixelBuffer, compositeCalendarLayersLinear } from './calendarComposite';
import { detectPhotoFocalPointFromRgba } from './photoFocalPoint';

export type CalendarWorkerRequest =
  | {
      readonly id: number;
      readonly kind: 'focal';
      readonly rgba: Uint8ClampedArray;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly id: number;
      readonly kind: 'composite';
      readonly width: number;
      readonly height: number;
      readonly paperColor: string;
      readonly layers: readonly Layer[];
      readonly entries: readonly { readonly layerId: string; readonly width: number; readonly height: number; readonly data: Uint8Array }[];
    }
    | {
      readonly id: number;
      readonly kind: 'bleed';
      readonly width: number;
      readonly height: number;
      readonly data: Uint8Array;
      readonly bleedPx: number;
    };

export type CalendarWorkerResponse =
  | { readonly id: number; readonly ok: true; readonly kind: 'focal'; readonly focus: Point }
  | { readonly id: number; readonly ok: true; readonly kind: 'pixels'; readonly width: number; readonly height: number; readonly data: Uint8Array }
  | { readonly id: number; readonly ok: false; readonly message: string };

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<CalendarWorkerRequest>) => void) | null;
  postMessage: (message: CalendarWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (event: MessageEvent<CalendarWorkerRequest>) => {
  const message = event.data;
  try {
    if (message.kind === 'focal') {
      const focus = detectPhotoFocalPointFromRgba(message.rgba, message.width, message.height);
      workerScope.postMessage({ id: message.id, ok: true, kind: 'focal', focus });
      return;
    }

    if (message.kind === 'composite') {
      const map = new Map<string, PixelBuffer>();
      for (const entry of message.entries) {
        map.set(entry.layerId, { width: entry.width, height: entry.height, data: entry.data });
      }
      const result = compositeCalendarLayersLinear(
        message.width,
        message.height,
        message.paperColor,
        message.layers,
        map,
      );
      workerScope.postMessage(
        { id: message.id, ok: true, kind: 'pixels', width: result.width, height: result.height, data: result.data },
        [result.data.buffer],
      );
      return;
    }

    const result = addBleedToPixelBuffer(
      { width: message.width, height: message.height, data: message.data },
      message.bleedPx,
    );
    workerScope.postMessage(
      { id: message.id, ok: true, kind: 'pixels', width: result.width, height: result.height, data: result.data },
      [result.data.buffer],
    );
  } catch (error) {
    workerScope.postMessage({
      id: message.id,
      ok: false,
      message: error instanceof Error ? error.message : 'Calendar worker step failed.',
    });
  }
};
