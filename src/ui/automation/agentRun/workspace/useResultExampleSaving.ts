import { useCallback, useState } from 'react';

/** Pending save presentation follows an opaque result identity, never its authority fields. */
export function useResultExampleSaving(currentResult: object | null) {
  const [pending, setPending] = useState<object | null>(null);
  const finish = useCallback((result: object) => {
    setPending((current) => current === result ? null : current);
  }, []);

  return {
    busy: pending !== null && pending === currentResult,
    begin: setPending,
    finish,
  };
}
