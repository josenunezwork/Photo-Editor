/** A document-space pinned note. Coordinates are image pixels, never screen space. */
export interface Annotation {
  id: string;
  x: number;
  y: number;
  text: string;
  createdAt: number;
}
