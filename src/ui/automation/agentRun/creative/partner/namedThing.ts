import { subjectAlphaSelection } from '@/lib/selection/subjectSelection';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';
import { computeSubjectCutoutWithFinder, isSubjectObjectFinderReady } from '@/ui/canvas/cutout-finder/subjectObjectFinder';

/**
 * One thing called by its name, looked for by the finder that serves Ask's named objects. It finds what stands out and
 * cannot read a name, so with more than one thing in the photo nothing is selected.
 */
export async function findNamedThing(): Promise<'selected' | 'no-finder' | 'unsure'> {
  if (!await isSubjectObjectFinderReady()) return 'no-finder';
  const { document: source } = useEditorStore.getState(), renderer = shopReadyPort()?.renderer();
  if (!source || !renderer || renderer.isContextLost()) return 'unsure';
  const { signal } = new AbortController();
  const seen = await renderer.readCompositePixelsSrgbAsync(source, signal);
  if (!seen || seen.width !== source.width || seen.height !== source.height) return 'unsure';
  const { width, height } = seen, rgba = new Uint8Array(seen.data);
  const found = await computeSubjectCutoutWithFinder({ identity: source, width, height, revision: source.revision, sourceTier: 'S0' }, rgba, source.id, signal);
  if (!found?.alpha || !found.fromObjectFinder || found.multipleProducts || useEditorStore.getState().document !== source) return 'unsure';
  useEditorStore.getState().applySelection(subjectAlphaSelection(width, height, found.alpha), 'replace', 'Select Subject');
  return 'selected';
}
