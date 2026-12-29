import { useId, useState } from 'react';

import { TriangleAlert } from 'lucide-react';

import { isLinkedFileTakenAsIs, isLinkedFileUnproven } from '@/lib/library/linkedSource';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { RESERVE_LABEL, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { REPLACED_FILES_COPY as COPY } from '@/ui/projects/replaced-files-lazy/replacedFilesCopy';
import { useReplacedPhotos } from '@/ui/projects/replaced-files-lazy/useReplacedPhotos';

import { ExportNameList } from './ExportGapLines';

const LOOK = { answered: true };

/**
 * Says before the export which photos lie on a replaced file: those left out, and those that go out as edited before. And
 * once which files nobody can check: the export takes their fingerprints, so the next one names them no more.
 */
export function ReplacedFilesInExport({ originals, photos }: {
  readonly originals: boolean;
  readonly photos: readonly LibraryDocumentRef[];
}): JSX.Element | null {
  const id = useId();
  const [shown, setShown] = useState(false);
  const replaced = useReplacedPhotos(photos, '', LOOK);
  const inExport = replaced.filter((ref) => photos.some((photo) => photo.id === ref.id));
  const isRead = ({ source }: LibraryDocumentRef) => originals || source.kind !== 'snapshot';
  const leftOut = inExport.filter((ref) => isRead(ref) && !isLinkedFileTakenAsIs(ref));
  const unproven = photos.filter((ref) => isRead(ref) && isLinkedFileUnproven(ref) && !leftOut.includes(ref));
  // The person already said that the file of these is another photo; an edited one goes out as it should.
  const isAnswered = ({ linkedFile }: LibraryDocumentRef) => linkedFile?.another !== undefined;
  const earlier = inExport.filter((ref) => !isRead(ref) && !isAnswered(ref));
  if (leftOut.length + earlier.length + unproven.length === 0) return null;
  return (
    <div aria-live="polite" className="grid gap-1.5 rounded-floating bg-warn-surface px-3 py-2 text-[11px] leading-4 text-primary" data-batch-export-replaced="true">
      <div className="flex items-start gap-x-2">
        <TriangleAlert aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} />
        <p className="min-w-0 grow" id={`${id}-line`}>
          {[leftOut.length > 0 ? COPY.export.leftOut(leftOut.length) : null, earlier.length > 0 ? COPY.export.earlier(earlier.length) : null, [...leftOut, ...earlier].every(isAnswered) ? null : COPY.export.say,
            unproven.length > 0 ? COPY.export.unproven(unproven.length) : null].filter(Boolean).join(' ')}
        </p>
        <button aria-controls={`${id}-names`} aria-describedby={`${id}-line`} aria-expanded={shown} className={TEXT_LINK} onClick={() => setShown((before) => !before)} type="button">
          <span className={RESERVE_LABEL} data-reserve={COPY.export.show}>{shown ? COPY.export.hide : COPY.export.show}</span>
        </button>
      </div>
      {shown ? (
        <div className="mo-reveal grid gap-2" id={`${id}-names`}>
          {([[COPY.export.leftOutGroup, leftOut], [COPY.export.earlierGroup, earlier], [COPY.export.unprovenGroup, unproven]] as const).map(([heading, group]) => group.length > 0 ? (
            <div className="grid gap-0.5" key={heading}>
              <p className="font-medium">{heading}</p>
              <ExportNameList label={heading} names={group.map(({ title }) => title)} />
            </div>
          ) : null)}
        </div>
      ) : null}
    </div>
  );
}
