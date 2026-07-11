export type GuideOrientation = 'horizontal' | 'vertical';

/** A document-space ruler guide. Horizontal guides store a y coordinate; vertical guides store x. */
export interface Guide {
  id: string;
  orientation: GuideOrientation;
  position: number;
}
