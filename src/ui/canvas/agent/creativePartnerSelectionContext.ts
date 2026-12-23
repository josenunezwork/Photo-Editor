import type { CreativeAssignmentCompileInputV1, CreativeAssignmentCompilerPortV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { bytesToBase64 } from '@/lib/automation/generalImage/pixels';
import { stampAdjustmentAreas } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

/**
 * Ask binds a partial editor selection as a private region for on-device adjustments. The
 * selection itself stays live on the document (ADR 0082), so the compiler keeps its two roles
 * separate:
 *
 * - shape and topology are judged on the document without its selection;
 * - the compiler compiles that selection-free document and the selection object the person made is
 *   put back, by reference, on what it produces, so the draft, its proof and the one Keep command
 *   carry exactly the selection that was live — never a copy, never a cleared one;
 * - the document's identity model elides the selection's pixel plane (a full-resolution
 *   `Float32Array`, ~18 MB of JSON at 1.6 MP) in favour of its identity, so currentness checks stay
 *   cheap. The embedded profile travels as lossless base64 because expanding each byte to a JSON
 *   property makes repeat currentness checks stall on camera profiles.
 *
 * Ask's owned adjustments carry their own scope. A whole-photo look drafted inside a selection takes that selection
 * as its area while it is drafted, so the draft, its proof and the kept edit all stay where it was asked for.
 */

const selectionTokens = new WeakMap<object, number>();
let nextSelectionToken = 1;
function identity(value: object): number {
  let token = selectionTokens.get(value);
  if (token === undefined) { token = nextSelectionToken++; selectionTokens.set(value, token); }
  return token;
}

/** The selection's identity, not its pixels: object, plane and descriptive fields. */
export function creativePartnerSelectionIdentityV1(selection: Selection | null): string | null {
  if (selection === null) return null;
  return JSON.stringify({ id: selection.id, width: selection.width, height: selection.height, feather: selection.feather,
    bounds: selection.bounds, object: identity(selection), plane: identity(selection.data), length: selection.data.length });
}

/**
 * The document model every Ask currentness check compares. Binary profile bytes stay exact and
 * the selection is compared by identity.
 */
export function creativePartnerDocumentModelV1(document: Document): string {
  const profile = document.embeddedColorProfile;
  if (document.selection === null && profile == null) return JSON.stringify(document);
  return JSON.stringify({
    ...document,
    embeddedColorProfile: profile == null ? profile : bytesToBase64(profile),
    selection: document.selection === null ? null : { creativePartnerSelectionIdentityV1: creativePartnerSelectionIdentityV1(document.selection) },
  });
}

const stripped = new WeakMap<Document, Document>();
const strippedSelection = new WeakMap<Document, Selection>();
/** The same document without its selection. Stable per input object, so identity checks still hold. */
export function creativePartnerDocumentWithoutSelectionV1(document: Document): Document {
  if (document.selection === null) return document;
  const held = stripped.get(document);
  if (held) return held;
  const next = Object.freeze({ ...document, selection: null }) as Document;
  stripped.set(document, next); strippedSelection.set(next, document.selection);
  return next;
}

/** The selection a stripped document stood for, or the document's own selection. */
function liveSelectionOf(document: Document): Selection | null {
  return strippedSelection.get(document) ?? document.selection;
}

/**
 * Wraps the owned-graph compiler so a document with a selection compiles as the same document
 * without one, and the anchor's selection object is put back on the result. Compile inputs may be
 * given either the live anchor or its stripped twin from `creativePartnerDocumentWithoutSelectionV1`;
 * both mean the same selection. The prepared-graph match requires the two compiled documents to
 * carry the very same selection object, then compares them as the plain compiler does.
 */
export function createCreativePartnerSelectionNeutralCompilerV1(compiler: CreativeAssignmentCompilerPortV1): CreativeAssignmentCompilerPortV1 {
  return Object.freeze<CreativeAssignmentCompilerPortV1>({
    compile(input: CreativeAssignmentCompileInputV1) {
      const selection = liveSelectionOf(input.anchorDocument);
      const compiled = compiler.compile({ ...input, sourceDocument: plain(input.sourceDocument), anchorDocument: plain(input.anchorDocument) });
      if (compiled.code !== 'compiled') return compiled;
      // The owned layers are self-contained: a region's own mask is the area, and a whole-photo edit
      // is the whole photo. The mark says so in the file, where an unmarked node from an older version means
      // "clipped by the selection that was saved with it".
      // Owned means every adjustment layer this compile added: the masked area stages and, on a layered photo, the
      // whole-photo stage.
      const owned = new Set([...compiled.proofStages.map(stage => stage.adjustmentLayerId),
        ...compiled.affectedLayerIds.filter(id => compiled.document.layers.some(layer => layer.id === id && layer.type === 'adjustment'))]);
      // A whole-photo look appended to the photo layer itself marks its own new nodes whole, or, drafted inside a
      // selection, gives them that selection as their area (the complement proof relies on it). The person's own
      // effects on that layer, and earlier kept looks, are untouched.
      const ownEffects = new Set(compiled.affectedEffectIds);
      const photo = compiled.document.layers[0];
      const marksPhoto = photo !== undefined && photo.type !== 'adjustment'
        && photo.effects.some(effect => ownEffects.has(effect.id) && effect.selection !== 'ignore');
      const own = marksPhoto ? stampAdjustmentAreas({ ...compiled.document, selection }, photo, photo.effects.filter(effect => ownEffects.has(effect.id))) : null;
      if (own?.ok === false) return Object.freeze({ code: 'refused' as const, reason: 'capacity' as const });
      const ownNodes = new Map(own?.nodes.map(node => [node.id, node.area ? node : { ...node, selection: 'ignore' as const }]));
      if (selection === null && owned.size === 0 && !marksPhoto) return compiled;
      const layers = compiled.document.layers.map((layer, index) => {
        const marked = index === 0 && marksPhoto
          ? { ...layer, effects: layer.effects.map(effect => ownNodes.get(effect.id) ?? effect) }
          : layer;
        return owned.has(layer.id) ? { ...marked, adjustmentSelection: 'ignore' as const } : marked;
      });
      return Object.freeze({ ...compiled, document: { ...compiled.document, layers, selection } });
    },
    matchesPreparedGraph(preview, committed, remap) {
      const selection = liveSelectionOf(preview.document);
      if (selection !== liveSelectionOf(committed.document)) return false;
      if (selection === null) return compiler.matchesPreparedGraph(preview, committed, remap);
      return compiler.matchesPreparedGraph({ ...preview, document: plain(preview.document) },
        { ...committed, document: plain(committed.document) }, remap);
    },
  });
}

/** A compile input document with no selection, mapping a stripped twin back to itself. */
function plain(document: Document): Document {
  return document.selection === null ? document : creativePartnerDocumentWithoutSelectionV1(document);
}
