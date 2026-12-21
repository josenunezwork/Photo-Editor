import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { createGeneralImageWorkerCapsClient } from '@/lib/automation/generalImage/client';
import { MAX_SANE_IMAGE_CHARGE_MICROS } from '@/lib/automation/generalImage/money';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_SPENDING_COPY as COPY } from './generalImageConnectionCopy';

const MICROS_PER_DOLLAR = 1_000_000;

function maxSpendDollars(): number {
  return MAX_SANE_IMAGE_CHARGE_MICROS / MICROS_PER_DOLLAR;
}

function dollarsToMicros(value: string): number | null {
  if (!/^\d{1,3}(?:\.\d{1,6})?$/.test(value) || Number(value) > maxSpendDollars()) return null;
  return Math.round(Number(value) * MICROS_PER_DOLLAR);
}

export function GeneralImageWorkerCaps({ pairingAddress }: Readonly<{ pairingAddress: string }>) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    {/* The door's quiet link style (EngineDoor.tsx `quiet`), so it reads beside Accounts… rather than as its own box. */}
    <summary className="focus-ring w-fit cursor-pointer list-none rounded text-[12px] text-secondary underline-offset-2 transition-colors duration-150 ease-pro hover:text-primary hover:underline [&::-webkit-details-marker]:hidden">{COPY.limitsLink}</summary>
    {open ? <WorkerCapsForm pairingAddress={pairingAddress} /> : null}
  </details>;
}

function WorkerCapsForm({ pairingAddress }: Readonly<{ pairingAddress: string }>) {
  const id = useId();
  const clientRef = useRef<ReturnType<typeof createGeneralImageWorkerCapsClient> | null>(null);
  const [session, setSession] = useState('');
  const [daily, setDaily] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'saved' | 'unavailable' | 'save-failed'>('loading');
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    clientRef.current = null;
    setStatus('loading');
    void import('@/lib/automation/generalImage/client')
      .then(({ createGeneralImageWorkerCapsClient }) => {
        if (controller.signal.aborted) return null;
        const client = createGeneralImageWorkerCapsClient(pairingAddress);
        clientRef.current = client;
        return client.read(controller.signal);
      })
      .then(caps => {
        if (!caps || controller.signal.aborted) return;
        setSession(String(caps.sessionMicros / MICROS_PER_DOLLAR));
        setDaily(String(caps.dailyMicros / MICROS_PER_DOLLAR));
        setStatus('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('unavailable'); });
    return () => controller.abort();
  }, [pairingAddress]);

  const sessionMicros = dollarsToMicros(session);
  const dailyMicros = dollarsToMicros(daily);
  const editable = status === 'ready' || status === 'saved';
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const signal = lifetime.current?.signal;
    const client = clientRef.current;
    if (!editable || !client || !signal || signal.aborted || sessionMicros === null || dailyMicros === null) return;
    setStatus('saving');
    void client.save({ sessionMicros, dailyMicros }, signal).then(() => {
      if (!signal.aborted) setStatus('saved');
    }).catch(() => { if (!signal.aborted) setStatus('save-failed'); });
  }
  const message = status === 'loading' ? COPY.loading : status === 'unavailable' ? COPY.unavailable
    : status === 'save-failed' ? COPY.saveFailed : status === 'saved' ? COPY.saved : null;
  return <form aria-label={COPY.limits} className="mt-2 grid gap-2" onSubmit={save}>
    <p id={id}>{COPY.help}</p>
    <fieldset aria-describedby={id} disabled={!editable} className="grid gap-2">
      <div className="grid grid-cols-2 gap-3">
        {([{ key: 'session', label: COPY.session, help: COPY.sessionHelp, value: session, set: setSession },
          { key: 'daily', label: COPY.daily, help: COPY.dailyHelp, value: daily, set: setDaily }]).map(({ key, label, help, value, set }) =>
          <div key={key} className="grid min-w-0 content-start gap-1">
            <label className="grid gap-1 text-primary">{label}
              <input type="number" min="0" max={maxSpendDollars()} step="0.000001" inputMode="decimal" required aria-describedby={`${id}-${key}`}
                className="numeric control-field focus-ring h-7 w-24 rounded bg-control-fill px-2 text-[12px] tabular-nums text-primary placeholder:text-muted transition-colors duration-150 ease-pro hover:bg-control-fill-hover [@media(pointer:coarse)]:min-h-11"
                value={value} onChange={event => { set(event.currentTarget.value); setStatus('ready'); }} />
            </label>
            <p className="text-muted" id={`${id}-${key}`}>{help}</p>
          </div>)}
      </div>
      <button type="submit" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={sessionMicros === null || dailyMicros === null}>{COPY.save}</button>
    </fieldset>
    {message ? <p role="status">{message}</p> : null}
  </form>;
}
