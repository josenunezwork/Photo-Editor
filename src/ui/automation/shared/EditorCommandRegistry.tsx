import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';

/**
 * Which product surface the registered command list describes.
 *
 * The Project Hub deliberately keeps the *full* command list registered so
 * search, shortcuts, and automation describe the product consistently; only the
 * visible File/Help actions stay executable and every obscured command carries a
 * `disabledReason`. That is not a bug and must not be "fixed" — but an agent
 * reading the catalog deserves to know which surface it is looking at, so the
 * registrant declares it here and the automation bridge reports it verbatim.
 */
export type EditorCommandSurfaceScope = 'editor' | 'project-hub';

/**
 * Distinguishes "nobody has registered a command list yet" from "the registered
 * list is genuinely empty". Before this existed both looked like `[]` to the
 * automation bridge, so an agent that listed commands during startup could not
 * tell a mounting app from a document with no commands.
 */
export type EditorCommandCatalogState = 'unpopulated' | 'populated';

export interface EditorCommandRegistrySnapshot {
  readonly commands: readonly EditorCommandSource[];
  readonly state: EditorCommandCatalogState;
  /** `null` while unpopulated — an unregistered catalog describes no surface. */
  readonly surfaceScope: EditorCommandSurfaceScope | null;
}

export interface EditorCommandRegistration {
  /**
   * Retires exactly this registration, whatever else registered in the
   * meantime. Releasing a superseded registration leaves the newer one active;
   * releasing the active one falls back to the newest still-live registration.
   */
  release: () => void;
}

export interface EditorCommandRegistrationOptions {
  readonly surfaceScope?: EditorCommandSurfaceScope;
}

export interface EditorCommandRegistryValue {
  /**
   * Legacy identity-guarded release kept for callers that still pair
   * `registerCommands`/`clearCommands`. Prefer the `release()` handle returned
   * by `registerCommands`: this variant can only find a registration whose
   * command array it still holds by identity.
   */
  clearCommands: (commands: readonly EditorCommandSource[]) => void;
  getCommands: () => readonly EditorCommandSource[];
  getSnapshot: () => EditorCommandRegistrySnapshot;
  registerCommands: (
    commands: readonly EditorCommandSource[],
    options?: EditorCommandRegistrationOptions,
  ) => EditorCommandRegistration;
  /** Calls `listener` whenever the active command list may have changed (a registration or a release). */
  subscribe: (listener: () => void) => () => void;
}

interface EditorCommandRegistryEntry {
  readonly commands: readonly EditorCommandSource[];
  readonly surfaceScope: EditorCommandSurfaceScope;
  readonly token: number;
}

const EMPTY_COMMANDS: readonly EditorCommandSource[] = [];

const UNPOPULATED_SNAPSHOT: EditorCommandRegistrySnapshot = {
  commands: EMPTY_COMMANDS,
  state: 'unpopulated',
  surfaceScope: null,
};

const EditorCommandRegistryContext = createContext<EditorCommandRegistryValue | null>(null);

export function EditorCommandRegistryProvider({ children }: { children: ReactNode }) {
  // A stack rather than a single slot. The previous single-slot design released
  // by array identity only, so a release that arrived after a newer
  // registration silently did nothing and the retired owner's command array —
  // whose `run` closures point at an unmounted tree — stayed live forever.
  // Token-keyed entries make every release find its own registration regardless
  // of mount/unmount ordering.
  const entriesRef = useRef<EditorCommandRegistryEntry[]>([]);
  const nextTokenRef = useRef(0);
  const listenersRef = useRef(new Set<() => void>());

  const value = useMemo<EditorCommandRegistryValue>(() => {
    const activeEntry = (): EditorCommandRegistryEntry | null => entriesRef.current[entriesRef.current.length - 1] ?? null;

    const notify = (): void => {
      for (const listener of [...listenersRef.current]) listener();
    };

    const release = (token: number): void => {
      const before = entriesRef.current.length;
      entriesRef.current = entriesRef.current.filter((entry) => entry.token !== token);
      if (entriesRef.current.length !== before) notify();
    };

    return {
      clearCommands: (commands) => {
        // Release the newest registration still holding this exact array.
        for (let index = entriesRef.current.length - 1; index >= 0; index -= 1) {
          const entry = entriesRef.current[index];

          if (entry && entry.commands === commands) {
            release(entry.token);
            return;
          }
        }
      },
      getCommands: () => activeEntry()?.commands ?? EMPTY_COMMANDS,
      getSnapshot: () => {
        const entry = activeEntry();

        return entry
          ? { commands: entry.commands, state: 'populated', surfaceScope: entry.surfaceScope }
          : UNPOPULATED_SNAPSHOT;
      },
      registerCommands: (commands, options) => {
        nextTokenRef.current += 1;

        const token = nextTokenRef.current;

        entriesRef.current = [
          ...entriesRef.current,
          { commands, surfaceScope: options?.surfaceScope ?? 'editor', token },
        ];
        notify();

        return { release: () => release(token) };
      },
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        return () => { listenersRef.current.delete(listener); };
      },
    };
  }, []);

  return (
    <EditorCommandRegistryContext.Provider value={value}>
      {children}
    </EditorCommandRegistryContext.Provider>
  );
}

export function useEditorCommandRegistry(): EditorCommandRegistryValue {
  const registry = useContext(EditorCommandRegistryContext);

  if (!registry) {
    throw new Error('EditorCommandRegistryProvider is missing.');
  }

  return registry;
}
