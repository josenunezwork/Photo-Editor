// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProjectEngineStatusLazy } from './ProjectEngineStatusLazy';

afterEach(cleanup);

it('draws no engine status in the project toolbar, however the engine is', () => {
  const { container } = render(<ProjectEngineStatusLazy header />);
  expect(container.querySelector('[data-engine-connection]')).toBeNull();
  expect(container.textContent).toBe('');
});
