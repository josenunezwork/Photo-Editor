import { creativeSourcePixelsAreTranslucentV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import { creativePreservationAllocationBudgetV1, CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import type { Document } from '@/model/Document';
import { creativePartnerDocumentWithoutSelectionV1 } from '@/ui/canvas/agent/creativePartnerSelectionContext';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import type { CreativePartnerCandidateAdapterDependenciesV1 } from '@/ui/canvas/agent/creativePartnerCandidateAdapter';
import type { CreativePartnerSourceRefusalDetailV1 } from './creativePartnerCanvasTypes';

type Read = () => ReturnType<CreativePartnerCandidateAdapterDependenciesV1['readEnvironment']>;

/** Why a photo was refused, read only after the adapter said no. Nothing here admits a photo or changes one. */
export function sourceRefusalReaders(read: Read) {
  /**
   * Asked only after the adapter refused: is the reason an empty or near-empty transparent single
   * raster (`maxAlpha < 16/255`)? Valid single-layer transparent cutouts are admitted directly.
   */
  const translucentSource = (expected: Document): boolean => {
    try {
      const live = read();
      const layer = live?.document === expected && expected.layers.length === 1 ? expected.layers[0]! : null;
      if (!live || !layer || layer.type !== 'raster' || expected.width * expected.height > CREATIVE_MAX_SOURCE_PIXELS_V1) return false;
      const storage = live.renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
      if (!creativePreservationAllocationBudgetV1(expected.width, expected.height, storage,
        expected.width * expected.height * 4 + 32 * 1024 * 1024, 'conservative-default').allowed) return false;
      const snapshot = live.renderer.captureCreativeNativeSnapshot(expected, layer.id);
      if (!creativeSourcePixelsAreTranslucentV1(snapshot) || !snapshot) return false;
      const visibleFloor = snapshot.storage === 'rgba8' ? 16 : 16 / 255;
      for (let i = 3; i < snapshot.data.length; i += 4) {
        if (snapshot.data[i]! >= visibleFloor) return false;
      }
      return true;
    } catch { return false; }
  };
  /**
   * MAGIC1 T. Asked only after the adapter refused: is the reason a layered document? Metadata only —
   * it reads no pixels and admits nothing — so Ask can name the reason instead of offering a flatten
   * that would destroy text, vector and adjustment layers.
   */
  const layeredSource = (expected: Document): CreativePartnerSourceRefusalDetailV1 | null => {
    try {
      if (expected.layers.length < 2) return null;
      const classified = classifyCreativePartnerExistingGraphV1(creativePartnerDocumentWithoutSelectionV1(expected));
      if (classified.code !== 'refused' || classified.reason === 'invalid-source' || classified.reason === 'selection' || classified.reason === 'duplicate-id') return null;
      const editableLayers = expected.layers.filter(layer => layer.type !== 'raster' || layer.text !== undefined || layer.vector !== undefined || layer.smartObject !== undefined).length;
      return Object.freeze({ source: 'layered', layers: expected.layers.length, editableLayers, layerReason: classified.reason });
    } catch { return null; }
  };
  /** Asked only after the adapter refused: do these layers add up to nothing a person can see? */
  const layersShowNothing = (expected: Document): boolean => {
    try {
      if (expected.layers.length < 2) return false;
      const { data } = read()!.renderer.captureCompositeSample(creativePartnerDocumentWithoutSelectionV1(expected), 768);
      return data.every((value, index) => index % 4 !== 3 || value < 16);
    } catch { return false; }
  };
  return { layeredSource, layersShowNothing, translucentSource };
}
