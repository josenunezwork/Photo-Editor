/** The choices of Turn into Shapes. Apart from its tracing, because the list of commands with values names them too. */
export const TRACE_PRESETS = ['logo', 'line-art', 'print'] as const;
/** The three starting points offered by Layer ▸ Turn into Shapes…. */
export type TracePreset = (typeof TRACE_PRESETS)[number];

export const TRACE_MIN_COLORS = 1;
export const TRACE_MAX_COLORS = 24;
export const TRACE_PRINT_MIN_COLORS = 6;
