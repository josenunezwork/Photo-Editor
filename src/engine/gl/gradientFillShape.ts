// The Gradient tool's shader limits as a leaf: the boot-time CPU ramp (`gradientRamp.ts`) reads them, and importing
// `gradientFill.ts` for two numbers would statically pull its Program and shader closure, and with it the renderer
// chunk, into the boot set.

/** Colour stops one gradient draw can carry as uniforms; a longer ramp keeps the CPU fill. */
export const GRADIENT_FILL_MAX_STOPS = 16;

export const GRADIENT_FILL_SHAPE = { linear: 0, reflected: 1, radial: 2, conical: 3 } as const;
