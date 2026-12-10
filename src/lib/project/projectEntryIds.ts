/** Project-reader repair for adjustment and layer-style ids that repeat across layers. */

interface EntryLayer {
  readonly effects: readonly { readonly id: string }[];
  readonly styles: readonly { readonly id: string }[];
}

/**
 * Gives a repeated adjustment or layer-style id a fresh one instead of refusing the archive.
 *
 * Unlike a repeated layer id, which leaves `parentId` and every asset path ambiguous, a repeated
 * effect or style id damages nothing in the file: each entry sits whole inside its own layer. And
 * this app wrote such files itself — Duplicate Layer once shared the source's `effects` and
 * `styles` arrays with the copy — so refusing them locked people out of projects they had saved.
 * The first holder keeps its id; later holders get a deterministic one, so repeated loads agree.
 */
export function reissueRepeatedEntryIds<L extends EntryLayer>(layers: readonly L[]): L[] {
  const reissue = <T extends { id: string }>(kind: 'effect' | 'style', pick: (layer: L) => readonly T[]) => {
    const taken = new Set(layers.flatMap((layer) => pick(layer).map((entry) => entry.id)));
    const seen = new Set<string>();

    return (layer: L, layerIndex: number): T[] | null => {
      let changed = false;
      const entries = pick(layer).map((entry, entryIndex) => {
        if (!seen.has(entry.id)) {
          seen.add(entry.id);
          return entry;
        }

        let attempt = 0;
        let id = `${kind}-reissued-${layerIndex.toString()}-${entryIndex.toString()}`;
        while (taken.has(id)) {
          attempt += 1;
          id = `${kind}-reissued-${layerIndex.toString()}-${entryIndex.toString()}-${attempt.toString()}`;
        }
        taken.add(id);
        seen.add(id);
        changed = true;
        return { ...entry, id };
      });

      return changed ? entries : null;
    };
  };
  const effectsFor = reissue('effect', (layer) => layer.effects);
  const stylesFor = reissue('style', (layer) => layer.styles);

  return layers.map((layer, index) => {
    const effects = effectsFor(layer, index);
    const styles = stylesFor(layer, index);
    return effects || styles ? { ...layer, ...(effects ? { effects } : {}), ...(styles ? { styles } : {}) } : layer;
  });
}
