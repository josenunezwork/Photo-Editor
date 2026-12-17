// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';

import {
  EditorCommandRegistryProvider,
  useEditorCommandRegistry,
} from './EditorCommandRegistry';

afterEach(cleanup);

function command(id: string): EditorCommandSource {
  return { enabled: true, group: 'Layer', id, run: () => undefined, title: id };
}

type Registry = ReturnType<typeof useEditorCommandRegistry>;

function captureRegistry(): Registry {
  let captured: Registry | null = null;

  function Probe() {
    captured = useEditorCommandRegistry();
    return null;
  }

  render(
    <EditorCommandRegistryProvider>
      <Probe />
    </EditorCommandRegistryProvider>,
  );

  if (!captured) {
    throw new Error('Registry probe did not run.');
  }

  return captured;
}

describe('EditorCommandRegistryProvider', () => {
  it('reports an unpopulated catalog before anyone registers', () => {
    const registry = captureRegistry();

    expect(registry.getSnapshot()).toEqual({ commands: [], state: 'unpopulated', surfaceScope: null });
    expect(registry.getCommands()).toEqual([]);
  });

  it('distinguishes a deliberately empty registration from an unpopulated catalog', () => {
    const registry = captureRegistry();

    registry.registerCommands([]);

    expect(registry.getSnapshot()).toEqual({ commands: [], state: 'populated', surfaceScope: 'editor' });
  });

  it('carries the declared surface scope through the snapshot', () => {
    const registry = captureRegistry();
    const commands = [command('layer:new')];

    registry.registerCommands(commands, { surfaceScope: 'project-hub' });

    expect(registry.getSnapshot()).toEqual({ commands, state: 'populated', surfaceScope: 'project-hub' });
  });

  it('returns to unpopulated — not to a stale array — once the last registration is released', () => {
    const registry = captureRegistry();
    const registration = registry.registerCommands([command('layer:new')]);

    registration.release();

    expect(registry.getSnapshot().state).toBe('unpopulated');
    expect(registry.getCommands()).toEqual([]);
  });

  it('retires only its own entry when a release lands after a newer registration', () => {
    const registry = captureRegistry();
    const stale = [command('stale')];
    const fresh = [command('fresh')];
    const staleRegistration = registry.registerCommands(stale);
    const freshRegistration = registry.registerCommands(fresh);

    // The unmount-reorder case: the retiring owner releases last.
    staleRegistration.release();

    expect(registry.getCommands()).toBe(fresh);

    freshRegistration.release();

    expect(registry.getSnapshot().state).toBe('unpopulated');
    // The stale array must not resurface as the active catalog.
    expect(registry.getCommands()).toEqual([]);
  });

  it('falls back to the newest still-live registration when the active one is released', () => {
    const registry = captureRegistry();
    const first = [command('first')];
    const second = [command('second')];

    registry.registerCommands(first, { surfaceScope: 'project-hub' });

    const secondRegistration = registry.registerCommands(second);

    secondRegistration.release();

    expect(registry.getSnapshot()).toEqual({ commands: first, state: 'populated', surfaceScope: 'project-hub' });
  });

  it('keeps clearCommands working for identity-paired callers without clobbering a newer registration', () => {
    const registry = captureRegistry();
    const stale = [command('stale')];
    const fresh = [command('fresh')];

    registry.registerCommands(stale);
    registry.registerCommands(fresh);
    registry.clearCommands(stale);

    expect(registry.getCommands()).toBe(fresh);

    registry.clearCommands(fresh);

    expect(registry.getSnapshot().state).toBe('unpopulated');
  });

  it('ignores clearCommands for an array that was never registered', () => {
    const registry = captureRegistry();
    const commands = [command('live')];

    registry.registerCommands(commands);
    registry.clearCommands([command('never-registered')]);

    expect(registry.getCommands()).toBe(commands);
  });

  it('tells subscribers when the active list changes, and stops after they unsubscribe', () => {
    const registry = captureRegistry();
    const heard: (readonly EditorCommandSource[])[] = [];
    const unsubscribe = registry.subscribe(() => heard.push(registry.getCommands()));
    const first = [command('first')];
    const second = [command('second')];

    const firstRegistration = registry.registerCommands(first);
    const secondRegistration = registry.registerCommands(second);
    secondRegistration.release();
    secondRegistration.release();

    expect(heard).toEqual([first, second, first]);

    unsubscribe();
    firstRegistration.release();

    expect(heard).toHaveLength(3);
    expect(registry.getSnapshot().state).toBe('unpopulated');
  });
});
