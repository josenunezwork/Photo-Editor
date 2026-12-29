import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import { outlineBeside, readShownOutline } from '@/lib/library/shownOutlineStore';
import type { LibraryProject } from '@/lib/library/types';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { PRIMARY, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { useFoundOutlines, type FoundOutline, type OutlineCandidate } from '@/ui/projects/project-methods-lazy/foundOutlines';
import { FOUND_OUTLINES_COPY as COPY } from '@/ui/projects/project-methods-lazy/foundOutlinesCopy';
import { openShowProduct } from '@/ui/projects/project-methods-lazy/showProductSession';
import type { useCatalogueLookProposal } from './useCatalogueLookProposal';

const FoundOutlinesDialog = lazy(() => import('@/ui/projects/project-methods-lazy/FoundOutlinesDialog'));

/** Twice the samples a look is tried on at most: enough to choose from, and soon there. */
const MOST = 10;

/**
 * The way on for a look with fewer than three samples: outlines of other photos, which the person checks on one page.
 * Those kept are the person's own from then on, for the samples and for the run after them.
 */
export function useSampleOutlines(project: LibraryProject, { authoring, step, chips, waitsForModel, asksForModel, committing }: ReturnType<typeof useCatalogueLookProposal>, quiet: boolean):
{ readonly line: string; readonly button: ReactNode; readonly dialog: ReactNode } | null {
  const [open, setOpen] = useState(false);
  const [used, setUsed] = useState<ReadonlySet<string>>(new Set());
  const { assessedOptions, trials, suggested, settings, documentById } = authoring;
  const passing = trials.length ? trials.filter(({ trial }) => trial?.result.status === 'checks-passed').map(({ refId }) => refId) : suggested;
  const stuck = step.kind === 'stuck' && step.reason !== 'not-tried' && !chips.adjusted && passing.length < 3 && !waitsForModel && !asksForModel && !committing;
  const passingKey = passing.join('\n'), background = settings.background;
  const candidates = useMemo(() => {
    if (!stuck) return [];
    const passed = new Set(passingKey.split('\n')), options = assessedOptions ?? [];
    // Two copies of one photo cannot both be samples.
    const files = new Set(options.filter(({ sample }) => passed.has(sample.id)).map(({ sample }) => sample.originalByteDigest));
    return options.filter(({ sample }) => !passed.has(sample.id) && !used.has(sample.id) && !files.has(sample.originalByteDigest) && Boolean(files.add(sample.originalByteDigest)))
      .slice(0, MOST).map(({ sample: { id } }): OutlineCandidate => ({
        id, title: documentById.get(id)?.title ?? id,
        open: async signal => {
          const source = await readProjectMethodSource(project, id, { ensureReadPermission }), witness = await methodSampleWitness(id, source);
          if (!witness) return null;
          const key = { projectId: project.id, projectCreatedAt: project.createdAt, photoId: id };
          const session = await openShowProduct(source, parseHexBackgroundColor(background), signal), { width, height } = session.photo;
          const before = await readShownOutline(key, witness);
          return { session, shown: before && before.width === width && before.height === height ? before.alpha : null, beside: outlineBeside(key, witness.pixelDigest, before) };
        },
      }));
  }, [assessedOptions, background, documentById, passingKey, project, stuck, used]);
  const { found, finding, forget, markWrong, turned, turn } = useFoundOutlines(`${project.id} samples ${background}`, candidates, stuck);
  if (!stuck || (!finding && found.length + passing.length < 3)) return null;
  const looked = async (right: readonly FoundOutline[], wrong: readonly FoundOutline[]) => {
    const kept = (await Promise.all(right.map(({ id, keep }) => keep().then(kept => kept ? [id] : [], () => [])))).flat();
    setOpen(false);
    markWrong(wrong.map(({ id }) => id));
    setUsed(before => new Set([...before, ...kept]));
    // Found again from the kept outline, should the look come back to them; until then their pictures are let go of.
    forget(right.map(({ id }) => id));
    if (passing.length + kept.length >= 3) authoring.tryOutlinedSamples([...passing, ...kept].slice(0, 5));
  };
  return {
    line: found.length ? COPY.sampleReady(found.length) : COPY.finding,
    button: <button className={`${quiet ? SECONDARY : PRIMARY} w-full`} data-sample-outlines-check="true" disabled={!found.length} onClick={() => setOpen(true)} type="button">{COPY.sampleCheck}</button>,
    dialog: open ? <Suspense fallback={null}><FoundOutlinesDialog finding={finding} found={found} onClose={() => setOpen(false)}
      onLooked={(right, wrong) => void looked(right, wrong)} onTurn={turn} turned={turned} samples={3 - passing.length} /></Suspense> : null,
  };
}
