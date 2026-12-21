import { describe, expect, it } from 'vitest';

import { brightPassFragmentShader } from './stylize';

/** Glow's bright pass at Threshold 100 %, shader text only; the WebGL2 pixels are in `glowThreshold.browser.test.ts`. */
describe('Glow at Threshold 100 % gives no glow, lower thresholds keep their ramp', () => {
  it('guards the degenerate smoothstep in the shader text', () => {
    expect(brightPassFragmentShader).not.toContain('smoothstep(uThreshold, min(1.0, uThreshold + 0.25), luma)');
    expect(brightPassFragmentShader).toContain('uThreshold < 1.0');
  });
});
