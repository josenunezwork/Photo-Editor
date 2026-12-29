/** Undo and Redo of the open project page, published by the page so Edit runs the very functions its keys run. */
export interface ProjectUndoMenu {
  readonly projectId: string;
  readonly createdAt: number;
  /** Work in front of the page, such as an export, holds it: the keys do nothing then, and neither may Edit. */
  readonly busy: boolean;
  readonly undo: (words?: ProjectUndoWords) => Promise<boolean>;
  readonly redo: (words?: ProjectUndoWords) => Promise<boolean>;
}

/** The same press, said in words: Ask gives the photos meant and hears the answer the page would have shown on its card. */
export interface ProjectUndoWords {
  readonly only?: ReadonlySet<string>;
  readonly answer: (message: string) => void;
}

let current: ProjectUndoMenu | null = null;
const listeners = new Set<() => void>();

/** Publishes the page's handlers; the returned function withdraws them only if they are still the current ones. */
export function publishProjectUndoMenu(menu: ProjectUndoMenu): () => void {
  current = menu;
  listeners.forEach(listener => listener());
  return () => {
    if (current !== menu) return;
    current = null;
    listeners.forEach(listener => listener());
  };
}

export function getProjectUndoMenu(): ProjectUndoMenu | null {
  return current;
}

export function subscribeProjectUndoMenu(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
