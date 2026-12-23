import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import type { deriveClassicalSubject } from './methodLocalSubject';

/**
 * Whether the object model may be asked about a photo the busy-scene reader refused. That reader looks for one shape apart
 * from a varied surface and gives up on a table, cloth or wall; the object model often cuts the product there cleanly.
 * Several shapes on a plain backdrop stay refused: they are evidence of several products, and the model answers one.
 */
export function busyObjectMayAnswer(classical: Pick<ReturnType<typeof deriveClassicalSubject>, 'evidence' | 'hasAlpha' | 'busy'>,
  scene: () => BusySubjectSceneEvidence | null): boolean {
  const { reason, route } = classical.evidence;
  return classical.busy && !classical.hasAlpha && route === 'busy-scene'
    && (reason === 'more-than-one-product' || reason === 'not-separated') && !!scene()?.variedBackdrop;
}

/** A person mask under this share of the frame, where SAM 3.1 is sure there is nobody, is a speck. */
const PERSON_SPECK_SHARE = 0.01;

/**
 * The object model's ports for a busy scene, noting whether the person model saw somebody. In a room a person may hold or
 * wear the product, so any mask left after SAM 3.1's say refuses, not only one covering a third of the outline.
 */
export function watchingForPeople(ports: LocalObjectModelPorts): { readonly ports: LocalObjectModelPorts; readonly sawPerson: () => boolean } {
  let seen = false;
  return { sawPerson: () => seen, ports: { segmentObject: ports.segmentObject, segmentPeople: async working => {
    const people = await ports.segmentPeople(working);
    if (people) seen = people.reduce((area, value) => area + Number(value >= 128), 0) >= people.length * PERSON_SPECK_SHARE;
    return people;
  } } };
}
