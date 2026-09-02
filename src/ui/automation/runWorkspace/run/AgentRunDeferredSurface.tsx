import { type ReactNode, Suspense } from 'react';

export function AgentRunDeferredSurface({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <p className="mt-2 text-[11px] text-muted" role="status">
          Loading Agent Run controls…
        </p>
      }
    >
      {children}
    </Suspense>
  );
}
