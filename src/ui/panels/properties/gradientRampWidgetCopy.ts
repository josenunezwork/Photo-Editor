export function gradientStopRemoveLabel(ordinal: number): string {
  return `Remove gradient stop ${ordinal}`;
}

export const gradientStopRemoveMinimumReason = 'A gradient needs at least 2 stops';
export const gradientStopAddLimitReason = '32 stops is the most a gradient can have';
export const gradientStopColumnHeaders = { color: 'Color', position: 'Position', opacity: 'Opacity' } as const;
