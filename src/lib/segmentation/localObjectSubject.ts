import { SALIENT_OBJECT_MODEL, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';

type Source = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
export interface LocalObjectModelPorts {
  /** The object model's probability plane for the whole frame. */
  readonly segmentObject: (source: Source) => Promise<SalientObjectProbability>;
  /**
   * A person mask on the raster it is given (the method's working grid; any value >= 128 is a person) from the bundled
   * person model, or null when it found none.
   */
  readonly segmentPeople: (working: Source) => Promise<Uint8Array | null>;
}

export interface LocalObjectMatte {
  readonly probability: SalientObjectProbability;
  readonly people: Uint8Array | null;
}

/** Reads the model planes for the method's admission checks without loading the project method. */
export async function readLocalObjectMatte(source: Source, working: Source, ports: LocalObjectModelPorts, signal?: AbortSignal): Promise<LocalObjectMatte | null> {
  let probability: SalientObjectProbability, people: Uint8Array | null;
  // Run in sequence because both models share one LiteRT runtime.
  try {
    signal?.throwIfAborted();
    probability = await ports.segmentObject(source);
    signal?.throwIfAborted();
    people = await ports.segmentPeople(working);
    signal?.throwIfAborted();
  } catch {
    signal?.throwIfAborted();
    return null;
  }
  if (probability.width !== SALIENT_OBJECT_MODEL.size || probability.height !== SALIENT_OBJECT_MODEL.size || probability.alpha.length !== probability.width * probability.height) return null;
  if (people && people.length !== working.width * working.height) return null;
  return { probability, people };
}
