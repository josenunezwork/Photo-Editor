import { useEffect, useLayoutEffect, useRef } from 'react';

import type { LaunchedFileActions } from './launchedFiles';

/**
 * Opens the files the installed web app is launched with. The browser keeps launches until a consumer is set, so
 * the code that opens them loads after start-up, and never loads where `launchQueue` does not exist.
 */
export function useLaunchedFiles(openFileByMode: LaunchedFileActions['openFileByMode'], openFileList: LaunchedFileActions['openFileList'], showToast: LaunchedFileActions['showToast']): void {
  const actionsRef = useRef<LaunchedFileActions>({ openFileByMode, openFileList, showToast });
  useLayoutEffect(() => { actionsRef.current = { openFileByMode, openFileList, showToast }; });
  useEffect(() => {
    const queue = window.launchQueue;
    if (!queue) return undefined;
    let live = true;
    void import('./launchedFiles').then(({ receiveLaunchedFiles }) => {
      if (live) receiveLaunchedFiles(queue, () => actionsRef.current);
    }).catch(() => undefined); // Offline before this part was stored: the browser still holds the launch.
    return () => { live = false; };
  }, []);
}
