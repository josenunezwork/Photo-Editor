import { subjectAlphaSelection } from '@/lib/selection/subjectSelection';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { computeAskSubjectCutout, isAskObjectFinderReady } from '@/ui/canvas/agent/partner/creativePartnerObjectFinder';

/**
 * One thing called by its name, looked for by the finder that serves Ask's named objects. It finds what stands out and
 * cannot read a name, so with more than one thing in the photo nothing is selected.
 */
export async function findNamedThing(actions: CanvasActions): Promise<'selected' | 'no-finder' | 'unsure'> {
  if (!await isAskObjectFinderReady()) return 'no-finder';
  const { document: source } = useEditorStore.getState(), renderer = shopReadyPort()?.renderer();
  if (!source || !renderer || renderer.isContextLost()) return 'unsure';
  const { signal } = new AbortController();
  const seen = await renderer.readCompositePixelsSrgbAsync(source, signal);
  if (!seen || seen.width !== source.width || seen.height !== source.height) return 'unsure';
  const { width, height } = seen, rgba = new Uint8Array(seen.data);
  const found = await computeAskSubjectCutout({ identity: source, width, height, revision: source.revision, sourceTier: 'full-resolution' }, rgba, source.id, signal);
  if (!found?.alpha || !found.fromObjectFinder || found.multipleProducts || useEditorStore.getState().document !== source) return 'unsure';
  useEditorStore.getState().applySelection(subjectAlphaSelection(width, height, found.alpha), 'replace', 'Select Subject');
  return 'selected';
}
