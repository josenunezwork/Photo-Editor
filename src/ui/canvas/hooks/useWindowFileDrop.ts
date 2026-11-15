import { useEffect, useState } from 'react';

/** Window fallback lets panels keep their own drop actions without opening a file twice. */
export function useWindowFileDrop(onDrop: (event: DragEvent) => void): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    let depth = 0;
    const reset = () => { depth = 0; setActive(false); };
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth += 1;
      setActive(!event.defaultPrevented);
    };
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      setActive(!event.defaultPrevented);
      event.preventDefault();
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setActive(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      onDrop(event);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') reset(); };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    // Capture retires the hint even when a project card consumes the drop.
    window.addEventListener('drop', reset, true);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', reset);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', reset);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', key);
    };
  }, [onDrop]);
  return active;
}
