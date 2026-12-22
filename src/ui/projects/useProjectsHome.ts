import { useEffect, useState } from 'react';

type ProjectsHome = typeof import('./home-lazy');
let loaded: ProjectsHome | null = null;

/** Templates and the long-list tools, fetched the first time they are `needed`. `failed` leaves the plain list and a blank new project. */
export function useProjectsHome(needed: boolean): { readonly home: ProjectsHome | null; readonly failed: boolean } {
  const [home, setHome] = useState(loaded);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!needed || home) return;
    let live = true;
    setFailed(false);
    void import('./home-lazy').then(module => { loaded = module; if (live) setHome(module); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [needed, home]);
  return { home, failed };
}
