import type { OpPreset } from '@/engine/ops/presets';

/**
 * The app's Looks as they were set until 26 December 2026. A saved project holds a Look only as its adjustments, and
 * steps recorded before a copy went with them only its id: with these the Look in both stays what it was.
 * Never change a row.
 */
export const FORMER_LOOKS: readonly OpPreset[] = [
  { id: 'vivid', label: 'Vivid', nodes: [{ type: 'vibrance', params: { vibrance: 0.4, saturation: 0.1 } }, { type: 'brightness-contrast', params: { contrast: 0.12 } }] },
  { id: 'dramatic', label: 'Dramatic', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.22 } }, { type: 'vibrance', params: { vibrance: 0.25 } }, { type: 'sharpen', params: { stdDev: 0.9, scale: 0.8, threshold: 0 } }, { type: 'vignette', params: { amount: -0.4, midpoint: 0.55, roundness: 0.5, feather: 0.5 } }] },
  { id: 'warm-sunset', label: 'Warm Sunset', nodes: [{ type: 'color-temperature', params: { temperature: 0.5, tint: 0.1 } }, { type: 'vibrance', params: { vibrance: 0.3 } }, { type: 'vignette', params: { amount: -0.3, feather: 0.6 } }] },
  { id: 'cool-cinema', label: 'Cool Cinematic', nodes: [{ type: 'color-balance', params: { cyanRed: [-0.15, 0, 0.12], magentaGreen: [0, 0, 0], yellowBlue: [0.2, 0.05, -0.12], preserveLuminosity: true } }, { type: 'vibrance', params: { vibrance: 0.15, saturation: -0.1 } }, { type: 'vignette', params: { amount: -0.35, feather: 0.5 } }] },
  { id: 'portra-soft', label: 'Portra Soft', nodes: [{ type: 'exposure', params: { exposure: 0.22, blackLevel: 0 }, opacity: 0.85 }, { type: 'color-temperature', params: { temperature: 0.18, tint: 0.04 } }, { type: 'vibrance', params: { vibrance: 0.22, saturation: -0.04 } }, { type: 'clarity', params: { amount: -0.18, radius: 42 }, opacity: 0.75 }, { type: 'film-grain', params: { intensity: 0.08, size: 1.1, monochrome: true }, opacity: 0.7 }, { type: 'vignette', params: { amount: -0.18, midpoint: 0.58, roundness: 0.45, feather: 0.65 } }] },
  { id: 'dreamy-glow', label: 'Dreamy Glow', nodes: [{ type: 'glow', params: { radius: 14, strength: 0.8, threshold: 0.35 } }, { type: 'vibrance', params: { vibrance: 0.2 } }] },
  { id: 'cross-process', label: 'Cross Process', nodes: [{ type: 'color-balance', params: { cyanRed: [0.1, 0.05, -0.1], magentaGreen: [-0.05, 0.02, 0.06], yellowBlue: [-0.12, 0, 0.15], preserveLuminosity: true } }, { type: 'vibrance', params: { vibrance: 0.35, saturation: 0.1 } }, { type: 'brightness-contrast', params: { contrast: 0.15 } }] },
  { id: 'teal-orange', label: 'Teal & Orange', nodes: [{ type: 'split-toning', opacity: 0.45, params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.6 } }, { type: 'vibrance', params: { vibrance: 0.2 } }, { type: 'clarity', params: { amount: 0.25, radius: 40 } }, { type: 'vignette', params: { amount: -0.3, feather: 0.5 } }] },
  { id: 'bleach-bypass', label: 'Bleach Bypass', nodes: [{ type: 'vibrance', params: { saturation: -0.55 } }, { type: 'brightness-contrast', params: { contrast: 0.3 } }, { type: 'clarity', params: { amount: 0.4, radius: 30 } }] },
  { id: 'clarity-pop', label: 'Clarity Pop', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.12 } }, { type: 'clarity', params: { amount: 0.6, radius: 50 } }, { type: 'vibrance', params: { vibrance: 0.25 } }] },
  { id: 'pencil-sketch', label: 'Pencil Sketch', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.1 } }, { type: 'sketch', params: { strength: 2.2 } }] },
  { id: 'comic-book', label: 'Comic Book', nodes: [{ type: 'vibrance', params: { vibrance: 0.35, saturation: 0.12 } }, { type: 'comic', params: { levels: 5, edge: 2.4 } }] },
  { id: 'oil-painting', label: 'Oil Painting', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.1 } }, { type: 'vibrance', params: { vibrance: 0.25 } }, { type: 'oil-paint', params: { radius: 6 } }, { type: 'clarity', params: { amount: 0.2, radius: 30 } }] },
  { id: 'lomo', label: 'Lomo', nodes: [{ type: 'vibrance', params: { vibrance: 0.4, saturation: 0.12 } }, { type: 'brightness-contrast', params: { contrast: 0.18 } }, { type: 'light-leak', params: { angle: 35, intensity: 1, coverage: 0.5, color: '#ff7a3c' }, opacity: 0.8 }, { type: 'vignette', params: { amount: -0.6, midpoint: 0.5, feather: 0.55 } }] },
  { id: 'tilt-shift-mini', label: 'Tilt-Shift Mini', nodes: [{ type: 'vibrance', params: { vibrance: 0.45, saturation: 0.25 } }, { type: 'brightness-contrast', params: { contrast: 0.16 } }, { type: 'tilt-shift', params: { blur: 16, center: 0.5, width: 0.24, orientation: 'horizontal' } }] },
  { id: 'cinematic-flare', label: 'Cinematic Flare', nodes: [{ type: 'split-toning', opacity: 0.45, params: { shadowColor: '#0e3b4a', highlightColor: '#ffb066', balance: 0, amount: 0.55 } }, { type: 'lens-flare', params: { posX: 0.76, posY: 0.24, intensity: 0.55, size: 1.1, color: '#fff0cc', posYFromTop: 1 }, opacity: 0.4 }, { type: 'vignette', params: { amount: -0.32, feather: 0.5 } }] },
  { id: 'retro-dither', label: 'Retro Dither', nodes: [{ type: 'brightness-contrast', params: { contrast: 0.12 } }, { type: 'vibrance', params: { vibrance: 0.2 } }, { type: 'dither', params: { levels: 4 } }] },
];
