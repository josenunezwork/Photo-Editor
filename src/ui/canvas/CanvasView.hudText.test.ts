import { describe, expect, it } from 'vitest';
import {
  guidePositionText,
  hudPanelWidth,
  pickedColorDetailText,
  rotationAngleText,
} from './canvasHudText';
import { transformMeasurement } from './CanvasView';

const deg = (value: number) => value * Math.PI / 180;

describe('canvas HUD text', () => {
  it('spells the Eyedropper detail in plain words', () => {
    expect(pickedColorDetailText({ target: 'foreground', source: 'layer', sampleSize: 1 })).toBe('Foreground · this layer · 1 px');
    expect(pickedColorDetailText({ target: 'background', source: 'merged', sampleSize: 5 })).toBe('Background · all layers · 5×5 px');
    expect(pickedColorDetailText({ target: 'foreground', source: 'merged', sampleSize: 3 })).toBe('Foreground · all layers · 3×3 px');
  });

  it('never uses the old short codes', () => {
    const text = pickedColorDetailText({ target: 'foreground', source: 'layer', sampleSize: 1 });
    expect(text).not.toMatch(/\bFG\b|\bBG\b|Point/);
  });

  it('formats the rotate angle with one decimal in (-180, 180]', () => {
    expect(rotationAngleText(deg(37.5))).toBe('37.5°');
    expect(rotationAngleText(0)).toBe('0.0°');
    expect(rotationAngleText(deg(-37.54))).toBe('-37.5°');
    expect(rotationAngleText(deg(180))).toBe('180.0°');
    expect(rotationAngleText(deg(-180))).toBe('180.0°');
    expect(rotationAngleText(deg(190))).toBe('-170.0°');
    expect(rotationAngleText(deg(360))).toBe('0.0°');
    expect(rotationAngleText(deg(725))).toBe('5.0°');
    expect(rotationAngleText(deg(-0.01))).toBe('0.0°');
    expect(rotationAngleText(Number.NaN)).toBe('0.0°');
  });

  it('names the guide axis and position in pixels', () => {
    expect(guidePositionText('vertical', 412.4)).toBe('x 412 px');
    expect(guidePositionText('horizontal', 119.6)).toBe('y 120 px');
    expect(guidePositionText('horizontal', -0.2)).toBe('y 0 px');
    expect(guidePositionText('vertical', -15)).toBe('x -15 px');
  });

  it('sizes a HUD panel to its widest line, clamped to the canvas', () => {
    expect(hudPanelWidth([60, 140.2], 49, 1000, 120)).toBe(190);
    expect(hudPanelWidth([20, 30], 49, 1000, 120)).toBe(120);
    expect(hudPanelWidth([400], 49, 300, 120)).toBe(288);
    expect(hudPanelWidth([Number.NaN, 50], 16, 1000)).toBe(66);
  });

  it('measures a transformed quad by its own sides and seats the chip off what is on screen', () => {
    // A 100 x 60 box turned 30 degrees about (100, 80): its sides stay 100 x 60.
    const c = Math.cos(deg(30)), s = Math.sin(deg(30));
    const turn = (x: number, y: number) => ({ x: 100 + c * (x - 100) - s * (y - 80), y: 80 + s * (x - 100) + c * (y - 80) });
    const turned = [turn(50, 50), turn(150, 50), turn(150, 110), turn(50, 110)] as const;
    const measured = transformMeasurement(turned);
    expect(Math.round(measured.size.w)).toBe(100);
    expect(Math.round(measured.size.h)).toBe(60);
    const xs = turned.map(({ x }) => x), ys = turned.map(({ y }) => y);
    expect(measured.rect.x).toBeCloseTo(Math.min(...xs));
    expect(measured.rect.y).toBeCloseTo(Math.min(...ys));
    expect(measured.rect.x + measured.rect.w).toBeCloseTo(Math.max(...xs));
    expect(measured.rect.y + measured.rect.h).toBeCloseTo(Math.max(...ys));

    // A corner drag that doubled the width reads the new size, not the source box.
    const stretched = transformMeasurement([{ x: 10, y: 20 }, { x: 210, y: 20 }, { x: 210, y: 80 }, { x: 10, y: 80 }]);
    expect(stretched).toEqual({ rect: { x: 10, y: 20, w: 200, h: 60 }, size: { w: 200, h: 60 } });
  });
});
