import { describe, expect, it } from 'vitest';

import {
  ZOOM_SLIDER_MAX,
  ZOOM_SLIDER_MIN,
  sliderPositionToZoom,
  zoomToSliderPosition,
} from './zoomSlider';

describe('zoomSlider', () => {
  it('maps the endpoints to 0 and 1', () => {
    expect(zoomToSliderPosition(ZOOM_SLIDER_MIN)).toBeCloseTo(0, 6);
    expect(zoomToSliderPosition(ZOOM_SLIDER_MAX)).toBeCloseTo(1, 6);
  });

  it('places 100% zoom near the middle of the travel', () => {
    const position = zoomToSliderPosition(1);
    expect(position).toBeGreaterThan(0.45);
    expect(position).toBeLessThan(0.52);
  });

  it('round-trips zoom values through the slider position', () => {
    for (const zoom of [0.02, 0.1, 0.5, 1, 2, 8, 32, 64]) {
      expect(sliderPositionToZoom(zoomToSliderPosition(zoom))).toBeCloseTo(zoom, 4);
    }
  });

  it('clamps out-of-range zoom and position inputs', () => {
    expect(zoomToSliderPosition(1000)).toBe(1);
    expect(zoomToSliderPosition(0)).toBe(0);
    expect(sliderPositionToZoom(2)).toBeCloseTo(ZOOM_SLIDER_MAX, 6);
    expect(sliderPositionToZoom(-1)).toBeCloseTo(ZOOM_SLIDER_MIN, 6);
  });

  it('is monotonically increasing', () => {
    let previous = -1;
    for (let position = 0; position <= 1; position += 0.05) {
      const zoom = sliderPositionToZoom(position);
      expect(zoom).toBeGreaterThan(previous);
      previous = zoom;
    }
  });
});
