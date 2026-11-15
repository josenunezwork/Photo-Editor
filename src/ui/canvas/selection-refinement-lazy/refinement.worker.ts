import { refinementMask, screenRefinementSource } from '@/lib/selection/refinementMask';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import type { Selection } from '@/model/Selection';

self.onmessage = (event: MessageEvent<{ source: Selection; kind: Exclude<RefinementKind, 'edge'>; radius: number; maxSide: number }>) => {
  try {
    const { source, kind, radius, maxSide } = event.data;
    const screen = screenRefinementSource(source, maxSide);
    if (screen !== source) {
      const draft = refinementMask(screen, kind, radius * screen.width / source.width);
      self.postMessage({ result: draft, draft: true }, { transfer: [draft.data.buffer] });
    }
    const result = refinementMask(event.data.source, event.data.kind, event.data.radius);
    self.postMessage({ result }, { transfer: [result.data.buffer] });
  } catch {
    self.postMessage({ result: null });
  }
};
