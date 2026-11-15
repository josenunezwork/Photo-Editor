export interface SubjectCutoutGrid {
  readonly width: number;
  readonly height: number;
}

export function subjectCutoutGrid(width: number, height: number): SubjectCutoutGrid {
  const scale = Math.min(1, 256 / width, 256 / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
