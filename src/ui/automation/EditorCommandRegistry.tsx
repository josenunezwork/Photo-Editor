import { createContext, useContext, useMemo, useRef, type ReactNode } from 'react';

import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';

interface EditorCommandRegistryValue {
  clearCommands: (commands: readonly EditorCommandSource[]) => void;
  getCommands: () => readonly EditorCommandSource[];
  registerCommands: (commands: readonly EditorCommandSource[]) => void;
}

const EditorCommandRegistryContext = createContext<EditorCommandRegistryValue | null>(null);

export function EditorCommandRegistryProvider({ children }: { children: ReactNode }) {
  const commandsRef = useRef<readonly EditorCommandSource[]>([]);
  const value = useMemo<EditorCommandRegistryValue>(() => ({
    clearCommands: (commands) => {
      if (commandsRef.current === commands) {
        commandsRef.current = [];
      }
    },
    getCommands: () => commandsRef.current,
    registerCommands: (commands) => {
      commandsRef.current = commands;
    },
  }), []);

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
