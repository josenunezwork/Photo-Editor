import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { createGeneralImageWorkerCapsClient } from '@/lib/automation/generalImage/client';
import { MAX_SANE_IMAGE_CHARGE_MICROS } from '@/lib/automation/generalImage/money';
import type { GeneralImageWorkerSpendCaps, GeneralImageWorkerSpendCapsRaise } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { FIELD_CLASS, FIELD_FIGURE_CLASS } from '@/ui/primitives/textFieldClass';
import { ENGINE_SPENDING_COPY as COPY } from './generalImageConnectionCopy';

const MICROS_PER_DOLLAR = 1_000_000;

function maxSpendDollars(): number {
  return MAX_SANE_IMAGE_CHARGE_MICROS / MICROS_PER_DOLLAR;
}

function dollarsToMicros(value: string): number | null {
  if (!/^\d{1,3}(?:\.\d{1,6})?$/.test(value) || Number(value) > maxSpendDollars()) return null;
  return Math.round(Number(value) * MICROS_PER_DOLLAR);
}

/** Exact, never rounded: the person agrees to this number. */
function exactDollars(micros: number): string {
  const dollars = micros / MICROS_PER_DOLLAR;
  return '$' + (micros % 10_000 === 0 && micros % MICROS_PER_DOLLAR !== 0 ? dollars.toFixed(2) : String(dollars));
}

function raiseQuestion({ from, to }: GeneralImageWorkerSpendCapsRaise): string {
  return [
    to.sessionMicros > from.sessionMicros ? COPY.raiseSession(exactDollars(from.sessionMicros), exactDollars(to.sessionMicros)) : '',
    to.dailyMicros > from.dailyMicros ? COPY.raiseDaily(exactDollars(from.dailyMicros), exactDollars(to.dailyMicros)) : '',
    // The engine holds the whole request back, so Cancel also leaves the lowered limit unsaved.
    to.sessionMicros < from.sessionMicros ? COPY.alsoLowersSession(exactDollars(from.sessionMicros), exactDollars(to.sessionMicros)) : '',
    to.dailyMicros < from.dailyMicros ? COPY.alsoLowersDaily(exactDollars(from.dailyMicros), exactDollars(to.dailyMicros)) : '',
  ].filter(Boolean).join(' ');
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
  const current = useRef<GeneralImageWorkerSpendCaps | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const [session, setSession] = useState('');
  const [daily, setDaily] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'saving' | 'saved' | 'unavailable' | 'save-failed' | 'raise-expired' | 'old-engine'>('loading');
  // `raise` outlives `asking` so the question keeps its words while the dialog closes.
  const [raise, setRaise] = useState<GeneralImageWorkerSpendCapsRaise | null>(null);
  const [asking, setAsking] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    clientRef.current = null;
    current.current = null;
    setAsking(false);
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
        current.current = caps;
        setSession(String(caps.sessionMicros / MICROS_PER_DOLLAR));
        setDaily(String(caps.dailyMicros / MICROS_PER_DOLLAR));
        setStatus('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('unavailable'); });
    return () => controller.abort();
  }, [pairingAddress]);

  const sessionMicros = dollarsToMicros(session);
  const dailyMicros = dollarsToMicros(daily);
  const editable = status === 'ready' || status === 'saved' || status === 'raise-expired' || status === 'old-engine';
  async function send(caps: GeneralImageWorkerSpendCaps, confirmation?: string | null) {
    const signal = lifetime.current?.signal;
    const client = clientRef.current;
    if (!editable || !client || !signal || signal.aborted) return;
    setStatus('saving');
    try {
      const asked = await client.save(caps, signal, confirmation);
      if (signal.aborted) return;
      if (asked) { setRaise(asked); setAsking(true); setStatus('ready'); return; }
      current.current = caps;
      setStatus('saved');
    } catch (error) {
      if (signal.aborted) return;
      const code = error instanceof Error && 'code' in error ? error.code : null;
      setStatus(code === 'confirmation-expired' || code === 'confirmation-refused' ? 'raise-expired'
        : code === 'invalid-request' && confirmation === null ? 'old-engine' : 'save-failed');
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const known = current.current;
    if (!known || sessionMicros === null || dailyMicros === null) return;
    const raising = sessionMicros > known.sessionMicros || dailyMicros > known.dailyMicros;
    void send({ sessionMicros, dailyMicros }, raising ? null : undefined);
  }
  const message = status === 'loading' ? COPY.loading : status === 'unavailable' ? COPY.unavailable
    : status === 'save-failed' ? COPY.saveFailed : status === 'saved' ? COPY.saved
      : status === 'raise-expired' ? COPY.raiseExpired : status === 'old-engine' ? COPY.raiseOldEngine : null;
  return <><form aria-label={COPY.limits} className="mt-2 grid gap-2" onSubmit={save}>
    <p id={id}>{COPY.help}</p>
    <fieldset aria-describedby={id} disabled={!editable} className="grid gap-2">
      <div className="grid grid-cols-2 gap-3">
        {([{ key: 'session', label: COPY.session, help: COPY.sessionHelp, value: session, set: setSession },
          { key: 'daily', label: COPY.daily, help: COPY.dailyHelp, value: daily, set: setDaily }]).map(({ key, label, help, value, set }) =>
          <div key={key} className="grid min-w-0 content-start gap-1">
            <label className="grid gap-1 text-primary">{label}
              <input type="number" min="0" max={maxSpendDollars()} step="0.000001" inputMode="decimal" required aria-describedby={`${id}-${key}`}
                className={FIELD_CLASS.panel + FIELD_FIGURE_CLASS + ' w-24'}
                value={value} onChange={event => { set(event.currentTarget.value); setStatus('ready'); }} />
            </label>
            <p className="text-muted" id={`${id}-${key}`}>{help}</p>
          </div>)}
      </div>
      <button ref={saveButton} type="submit" className={`${ASK_CONTROL_CLASS} w-fit`} disabled={sessionMicros === null || dailyMicros === null}>{COPY.save}</button>
    </fieldset>
    {message ? <p role="status">{message}</p> : null}
  </form>
  {raise ? <ConfirmDialog open={asking} onOpenChange={setAsking} title={COPY.raiseTitle} body={raiseQuestion(raise)} confirmLabel={COPY.raiseConfirm}
    onConfirm={() => send(raise.to, raise.confirmation)} returnFocusFallback={() => saveButton.current} /> : null}
  </>;
}
