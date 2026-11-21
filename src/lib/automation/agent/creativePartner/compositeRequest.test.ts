import { describe, expect, it } from 'vitest';
import { isCompositeIntegrationRequestV1 } from './compositeRequest';

describe('compositeRequest', () => {
  it('allows standalone grounded product floor and contact shadows on-device', () => {
    for (const wording of [
      'add a soft floor shadow',
      'add a subtle floor shadow',
      'add a natural floor shadow',
      'add a floor shadow',
      'add a soft ground shadow',
      'add a contact shadow',
      'add a soft shadow underneath',
      'add a drop shadow',
      'lift the shadows under the bridge',
    ]) {
      expect(isCompositeIntegrationRequestV1(wording)).toBe(false);
    }
  });

  it('keeps directional wall/scene shadows and multi-element scene compositing on the image engine', () => {
    for (const wording of [
      'cast a dramatic sunset shadow across the wall',
      'add a long directional shadow on the wall',
      'match the lighting to the room',
      'blend the locker into the hallway scene',
      'soften the jagged cut-out edges',
      'ground all the people in the room with shadows',
    ]) {
      expect(isCompositeIntegrationRequestV1(wording)).toBe(true);
    }
  });
});
