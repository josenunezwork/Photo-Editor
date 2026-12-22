// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { generalImageStepRailHidden } from './GeneralImageStepRail';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('hides the rail only while its lone step is selected', () => {
  expect(generalImageStepRailHidden(1, 1)).toBe(true);
  expect(generalImageStepRailHidden(1, 0)).toBe(false);
  expect(generalImageStepRailHidden(2, 2)).toBe(false);
});
