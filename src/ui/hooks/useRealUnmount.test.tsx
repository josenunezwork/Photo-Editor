// @vitest-environment jsdom
// `useRealUnmount` ends work only on a real unmount: not on StrictMode's rehearsal, not on a hot reload (React
// Refresh cleans up and sets up every effect again with state kept), and once, one microtask after the cleanup.
import { afterEach, describe, expect, it, vi } from 'vitest';

// React Refresh must hook into React before react-dom loads, as the dev server's preamble does.
const refresh = await vi.hoisted(async () => {
  const runtime = await import('react-refresh/runtime');
  runtime.injectIntoGlobalHook(globalThis);
  return runtime;
});
const { StrictMode, useEffect, useState } = await import('react');
const { act, cleanup, render } = await import('@testing-library/react');
const { useRealUnmount } = await import('./useRealUnmount');

const flushMicrotasks = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

afterEach(() => { cleanup(); });

/** A component using the hook; each call makes a new version of it (as an edit does), all writing to one log. */
function probes() {
  const calls: string[] = [];
  const setups = { count: 0 };
  let read: { mounted: () => boolean; count: number } | null = null;
  const version = () => function Probe(props: { readonly label: string }) {
    const [count] = useState(() => Math.random());
    const handle = useRealUnmount(() => { calls.push(props.label); });
    useEffect(() => { setups.count += 1; }, []);
    read = { mounted: handle.mounted, count };
    return null;
  };
  return { calls, setups, version, read: () => read! };
}

describe('useRealUnmount', () => {
  it('does not end on StrictMode\'s rehearsal; ends once, a microtask after a real unmount, with the latest callback', async () => {
    const { calls, version, read } = probes();
    const Probe = version();
    const view = render(<StrictMode><Probe label="first" /></StrictMode>);
    await flushMicrotasks();
    expect(calls).toEqual([]);
    expect(read().mounted()).toBe(true);
    view.rerender(<StrictMode><Probe label="latest" /></StrictMode>);
    const { mounted } = read();
    view.unmount();
    expect(mounted()).toBe(false);
    expect(calls).toEqual([]);
    await flushMicrotasks();
    expect(calls).toEqual(['latest']);
    await flushMicrotasks();
    expect(calls).toEqual(['latest']);
  });

  it('does not end on a hot reload, which runs every cleanup and set-up again with state kept', async () => {
    const { calls, setups, version, read } = probes();
    const Probe = version();
    function Host() { return <Probe label="host" />; }
    refresh.register(Probe, 'useRealUnmount.test/Probe');
    refresh.register(Host, 'useRealUnmount.test/Host');
    const view = render(<StrictMode><Host /></StrictMode>);
    await flushMicrotasks();
    const before = read().count;
    const setupsBefore = setups.count;
    // A new version of the same component, as an edit makes.
    refresh.register(version(), 'useRealUnmount.test/Probe');
    await act(async () => { refresh.performReactRefresh(); });
    await flushMicrotasks();
    // The reload ran the effects again (cleanup, then set-up) and kept the state.
    expect(setups.count).toBe(setupsBefore + 1);
    expect(read().count).toBe(before);
    expect(read().mounted()).toBe(true);
    expect(calls).toEqual([]);
    view.unmount();
    await flushMicrotasks();
    expect(calls).toEqual(['host']);
  });
});
