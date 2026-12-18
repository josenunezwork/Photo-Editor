import { Suspense, useContext, useEffect, type ReactNode } from 'react';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import type { EngineDoorBodyProps } from './EngineDoor';
import { EngineDoorCommandOnAsk } from './engineDoorCommandOnAsk';

/**
 * The door's body (its checks, its one fix, the worker's abilities) loads as agent-ask-surfaces, fetched as soon as a
 * status, a reconnect control or the setup mounts; until it lands the caller's fallback holds its place. A static
 * import put the whole door in Ask's first download for people who never open it. One seat serves every caller, so
 * one fetch readies all of them.
 */
const EngineDoorBody = retryableSurface(async () => ({ default: (await import('./EngineDoor')).EngineDoorBody }), 'Engine', 'inline');

/** Fetches the door's body; once it settles every seat draws the door at once, with no fallback frame. */
export function preloadEngineDoorBody(): Promise<void> {
  return EngineDoorBody.preload();
}

export function EngineDoorSeat({ fallback = null, commandOnAsk, ...props }: EngineDoorBodyProps & { readonly fallback?: ReactNode }) {
  const inPopover = useContext(EngineDoorCommandOnAsk);
  useEffect(() => { void preloadEngineDoorBody(); }, []);
  return <Suspense fallback={fallback}><EngineDoorBody {...props} commandOnAsk={commandOnAsk ?? inPopover} /></Suspense>;
}
