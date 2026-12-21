import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LookRequestRouteResult } from '@/ui/projects/catalogue-flow/lookRequestRoute';
import { askProjectLookRevision, provideAskProjectLook } from './askProjectLookPort';

const revision = { kind: 'revise', settings: {}, followsPhotos: false, changed: [], line: 'Light grey background.' } as unknown as LookRequestRouteResult;
let withdraw: (() => void) | null = null;
const provide = (route: (words: string) => LookRequestRouteResult | null) => {
  const port = { projectId: 'p1', route: vi.fn(route), revise: vi.fn(() => true) };
  withdraw = provideAskProjectLook(port);
  return port;
};
afterEach(() => { withdraw?.(); withdraw = null; });

describe('askProjectLookRevision', () => {
  // The send button reads this while the person types, so it may read the page's look but never change it.
  it('reads a revision of the page look without revising it', () => {
    const port = provide(() => revision);
    expect(askProjectLookRevision('p1', 'light grey background')).toEqual({ port, revision });
    expect(port.route).toHaveBeenCalledWith('light grey background');
    expect(port.revise).not.toHaveBeenCalled();
  });
  it('is null for words handed on to Ask, a look that cannot change, another project or no page', () => {
    provide(words => words === 'busy' ? null : { kind: 'hand-to-ask', words } as LookRequestRouteResult);
    expect(askProjectLookRevision('p1', 'put it on a beach')).toBeNull();
    expect(askProjectLookRevision('p1', 'busy')).toBeNull();
    expect(askProjectLookRevision('p2', 'put it on a beach')).toBeNull();
    expect(askProjectLookRevision(null, 'put it on a beach')).toBeNull();
    withdraw?.();
    expect(askProjectLookRevision('p1', 'put it on a beach')).toBeNull();
  });
});
