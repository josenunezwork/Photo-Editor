/**
 * What ties the sizes made from one picture together, so that a change in one of them can go to the others. They share a
 * family, a layer has the same key in each of them, and every size remembers what it last had in common with the others.
 */
export const LINKED_PARTS = ['madeOf', 'words', 'type', 'shape', 'picture', 'mask', 'looks', 'styles', 'mix', 'shown', 'group'] as const;
export type LinkedPart = (typeof LINKED_PARTS)[number];

/** One part of a layer, as it was here when this size last agreed on it with another one. */
export interface AgreedPart {
  /** A print of this size's own value then. Another print now means that it was changed here since. */
  readonly own: string;
  /** The print it had in the size it comes from, and which turn of the value that was; the same in every size that took it. */
  readonly version: string;
  /** The size it comes from. */
  readonly by: string;
  /** What it was before that, oldest first, so that a size long closed never gives an old value for a new one. */
  readonly seen?: readonly string[];
  /** A person wants it this way here. A later change of it elsewhere is asked about first. */
  readonly ownWay?: true;
  /** What a person had made of it here when another size was brought over. Still so at the next one, it is meant for here only. */
  readonly passed?: string;
}

export interface AgreedLayer {
  /** The size the layer came from. */
  readonly by: string;
  /** What was agreed on it, also of one that is gone: a size where it is something else by now is asked first. */
  readonly parts: Readonly<Partial<Record<LinkedPart, AgreedPart>>>;
  /** It was taken out here because the size `by` took it out. */
  readonly gone?: true;
  /** Only this size has it, such as the color that fills the room beside a photo. */
  readonly alone?: true;
  /** As for a part: the layer was put in or taken out here only. */
  readonly passed?: true;
}

export interface SizeLink {
  readonly family: string;
  /** This size's own id in the family. */
  readonly size: string;
  /** How the photo under everything met this shape. */
  readonly fit: 'cover' | 'stretch' | 'whole';
  /** Keys of the layers that do not go by their id: opening a file gives every layer a new one. */
  readonly keys: Readonly<Record<string, string>>;
  readonly layers: Readonly<Record<string, AgreedLayer>>;
}

export const layerKey = (link: SizeLink, layerId: string): string => link.keys[layerId] ?? layerId;

/** The same link in a document whose layers were given new ids. */
export function withRenewedLayerIds(link: SizeLink, renewed: ReadonlyMap<string, string>): SizeLink {
  return { ...link, keys: Object.fromEntries([...renewed].map(([before, after]) => [after, layerKey(link, before)])) };
}
