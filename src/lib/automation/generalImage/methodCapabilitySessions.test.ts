import { describe, expect, it } from 'vitest';
import { CAPABILITY_HARD_CEILINGS } from './capability/capabilityProtocol';
import { CAPABILITY_SET_EDGE, MAX_CAPABILITY_SET_TILES } from './methodCapabilitySessions';

describe('capability set tiles', () => {
  // The session helper keeps its own copy of the input ceiling so the compiler stays lazy;
  // this pins the copy to the real ceiling.
  it('derives the tile cap from the capability hard input ceiling', () => {
    expect(MAX_CAPABILITY_SET_TILES).toBe(
      Math.floor(CAPABILITY_HARD_CEILINGS.maxInputPixels / (CAPABILITY_SET_EDGE * CAPABILITY_SET_EDGE)),
    );
  });
});
