import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';

export interface AskInitialRequest {
  readonly session: CreativePartnerCanvasSessionV1;
  readonly text: string;
  readonly draftGeneration: number;
  phase: 'pending' | 'cancelled' | 'retired';
}

type AskInitialRequestStatus = 'idle' | 'pending' | 'cancelled-checking' | 'cancelled';

/** Revocation owns queued dispatch only; native source admission keeps its own lifetime. */
export function useAskInitialRequest() {
  const [status, setStatus] = useState<AskInitialRequestStatus>('idle');
  const owner = useRef<{ live: boolean; request: AskInitialRequest | null }>({ live: true, request: null });
  const draftGeneration = useRef(0);

  useEffect(() => {
    const lifetime = owner.current;
    lifetime.live = true;
    return () => {
      lifetime.live = false;
      if (lifetime.request) lifetime.request.phase = 'retired';
      lifetime.request = null;
    };
  }, []);

  const retire = useCallback(() => {
    if (owner.current.request) owner.current.request.phase = 'retired';
    owner.current.request = null;
    if (owner.current.live) setStatus('idle');
  }, []);
  const editDraft = useCallback(() => { draftGeneration.current += 1; }, []);

  const begin = (session: CreativePartnerCanvasSessionV1, text: string): AskInitialRequest | null => {
    if (!owner.current.live || owner.current.request) return null;
    const request: AskInitialRequest = { session, text, draftGeneration: draftGeneration.current, phase: 'pending' };
    owner.current.request = request;
    setStatus('pending');
    return request;
  };
  const cancel = (): boolean => {
    const request = owner.current.request;
    if (!owner.current.live || request?.phase !== 'pending') return false;
    request.phase = 'cancelled';
    setStatus('cancelled-checking');
    return true;
  };
  const settle = (request: AskInitialRequest, session: CreativePartnerCanvasSessionV1 | null, admitted: boolean): boolean => {
    if (!owner.current.live || owner.current.request !== request) return false;
    const cancelled = request.phase === 'cancelled';
    const dispatch = request.phase === 'pending' && request.session === session && admitted;
    // Consume before calling the coordinator: synchronous publication can reenter presentation.
    request.phase = 'retired';
    owner.current.request = null;
    setStatus(cancelled && request.session === session ? 'cancelled' : 'idle');
    return dispatch;
  };

  return {
    status, begin, cancel, settle, retire, editDraft,
    owns: (request: AskInitialRequest) => owner.current.request === request,
    captureDraftGeneration: () => draftGeneration.current,
    ownsDraftGeneration: (generation: number) => draftGeneration.current === generation,
  };
}
