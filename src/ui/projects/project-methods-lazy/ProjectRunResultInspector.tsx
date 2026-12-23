import { useEffect, useState } from 'react';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { InspectorViewportCandidate } from './ProjectMethodInspectorViewport';
import { PROJECT_METHOD_INSPECTOR_COPY } from './projectMethodInspectorCopy';
import { ProjectMethodSampleInspector } from './ProjectMethodSampleInspector';
import { PROJECT_ROLE_METHOD_COPY as COPY } from './projectRoleMethodCopy';

/** The full-size pixels of one result: the photo as read, and the result drawn from it. Null: it can't be drawn again. */
export type RunResultPair = Readonly<{ before: Raster; after: Raster }> | null;

const pixels = ({ width, height, data }: Raster) =>
  ({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });

/** Before laid under the result: pixel for pixel when they are one size, else fitted and centered in the result's frame. */
export function runResultCandidate({ before, after }: NonNullable<RunResultPair>): InspectorViewportCandidate {
  const scale = Math.min(after.width / before.width, after.height / before.height);
  return { width: after.width, height: after.height, source: pixels(before), preview: pixels(after),
    transform: { scale, translateX: (after.width - before.width * scale) / 2, translateY: (after.height - before.height * scale) / 2 } };
}

/** The shared Inspect view over a run's results. One photo's full-size pixels are held at a time, made when it is shown. */
export default function ProjectRunResultInspector({ photoIds, initialId, title, load, onClose, returnFocus }: {
  readonly photoIds: readonly string[];
  readonly initialId: string;
  readonly title: (photoId: string) => string;
  /** Belongs to the run the view was opened from, so it stays the same while this is open. */
  readonly load: (photoId: string) => Promise<RunResultPair>;
  readonly onClose: () => void;
  readonly returnFocus: (photoId: string) => HTMLElement | null;
}) {
  const [index, setIndex] = useState(() => Math.max(0, photoIds.indexOf(initialId)));
  const [shown, setShown] = useState<{ photoId: string; candidate: InspectorViewportCandidate | null } | null>(null);
  const photoId = photoIds[index]!;
  useEffect(() => {
    let current = true;
    void load(photoId).catch(() => null).then(pair => {
      if (current) setShown({ photoId, candidate: pair && runResultCandidate(pair) });
    });
    return () => { current = false; };
  }, [photoId, load]);
  const loaded = shown?.photoId === photoId ? shown : null;
  return <ProjectMethodSampleInspector title={title(photoId)} candidate={loaded?.candidate ?? null} initialMode="fit"
    status={loaded ? COPY.inspectUnavailable : PROJECT_METHOD_INSPECTOR_COPY.loading}
    labels={COPY.inspectLabels} pager={{ index, total: photoIds.length, onIndex: setIndex }}
    onClose={onClose} returnFocus={() => returnFocus(photoId)} />;
}
