export interface CatalogueMeasurement {
  readonly width: number;
  readonly height: number;
  readonly background: number | null;
  readonly brightness: number | null;
  readonly framing: { readonly fill: number; readonly x: number; readonly y: number } | null;
  readonly clipped: number | null;
  readonly busy: boolean;
  /** Several pieces on a plain backdrop, but the extras are small marks in a frame corner. */
  readonly cornerLogo?: boolean;
  readonly subjectReason: string | null;
  /** Roll of a rectilinear product in degrees (positive: turned clockwise); null when it cannot be measured. */
  readonly tiltDegrees?: number | null;
}
