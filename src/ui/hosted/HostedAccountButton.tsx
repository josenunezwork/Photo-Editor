import { useState } from 'react';

import {
  CreditCard,
  LogOut,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';

import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';

import { useHostedAccess } from './HostedAccessContext';
import { EnergyMark } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
const WORKING_VIEW = energyView('working');

export function HostedAccountButton() {
  const hosted = useHostedAccess();
  const [open, setOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState('');
  const [understandsLocalFiles, setUnderstandsLocalFiles] = useState(false);
  // The gate exposes one shared error for billing and deletion. Each surface
  // records the error present when it opens and only alerts a different one,
  // so a stale failure from the other surface is not shown as this one's.
  // State, not a ref: clearing it must re-render even when the gate re-raises
  // an identical string (its own setState would bail out).
  const [accountStaleError, setAccountStaleError] = useState<string | null>(null);
  const [deleteStaleError, setDeleteStaleError] = useState<string | null>(null);
  if (!hosted.enabled || !hosted.grant) return null;

  const paid = hosted.grant.access === 'paid';
  const emailMatches = Boolean(
    hosted.userEmail
    && confirmationEmail.trim().toLowerCase() === hosted.userEmail.trim().toLowerCase(),
  );
  const accountError = hosted.error !== accountStaleError ? hosted.error : null;
  const deleteError = hosted.error !== deleteStaleError ? hosted.error : null;
  const confirmDeletion = async () => {
    if (!emailMatches || !understandsLocalFiles) return;
    setDeleteStaleError(null);
    if (await hosted.deleteAccount(confirmationEmail)) setDeleteOpen(false);
  };
  return (
    <>
      <button
        aria-label={`Hosted account. ${paid ? 'Pro subscriber' : 'Free seat'}.`}
        className="focus-ring mr-2 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-border bg-input px-2 text-[10px] text-secondary hover:bg-hover hover:text-primary"
        onClick={() => {
          setAccountStaleError(hosted.error);
          setOpen(true);
        }}
        type="button"
      >
        {paid ? <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-accent" /> : <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-accent" />}
        <span className="hidden min-[1260px]:inline">{paid ? 'Pro' : `${hosted.grant.activeFreeSeats}/${hosted.grant.freeSeatLimit} free`}</span>
      </button>
      <Dialog
        description={hosted.userEmail ?? 'Signed-in hosted account'}
        onOpenChange={setOpen}
        open={open}
        title="Hosted Account"
      >
        <div className="flex items-center justify-between rounded border border-border bg-input px-3 py-3">
          <div>
            <div className="text-[12px] font-medium">{paid ? 'Pro access' : 'Free active seat'}</div>
            <div className="mt-0.5 text-[10px] text-muted">{paid ? 'Guaranteed admission' : `${hosted.grant.activeFreeSeats} of ${hosted.grant.freeSeatLimit} free seats active`}</div>
          </div>
          <span className="rounded-full bg-accent-muted px-2 py-1 text-[10px] font-semibold text-accent-hover">{paid ? 'PAID' : 'FREE'}</span>
        </div>
        {accountError ? <p className="mt-3 rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" role="alert">{accountError}</p> : null}
        <button
          className="focus-ring mt-4 inline-flex h-9 w-full items-center justify-center gap-2 rounded bg-action ring-1 ring-inset ring-action-border px-3 text-[11px] font-semibold text-white hover:bg-action-hover disabled:opacity-60"
          disabled={hosted.billingBusy !== null}
          onClick={() => {
            setAccountStaleError(null);
            void (paid ? hosted.openBillingPortal() : hosted.startCheckout());
          }}
          type="button"
        >
          {hosted.billingBusy ? <span aria-hidden="true" className="inline-flex h-4 w-4 items-center justify-center"><EnergyMark view={WORKING_VIEW} ask={false} /></span> : <CreditCard aria-hidden="true" className="h-4 w-4" />}
          {paid ? 'Manage subscription' : 'Review Pro options'}
        </button>
        {!paid ? <p className="mt-2 text-[10px] leading-4 text-muted">The current price, taxes, and renewal terms are shown by Stripe before you pay.</p> : null}
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <button
            className="focus-ring inline-flex items-center gap-1.5 rounded px-3 py-2 text-[11px] text-primary hover:bg-danger-surface disabled:opacity-60"
            disabled={hosted.deleteBusy || hosted.signOutBusy}
            onClick={() => {
              setOpen(false);
              setConfirmationEmail('');
              setUnderstandsLocalFiles(false);
              setDeleteStaleError(hosted.error);
              setDeleteOpen(true);
            }}
            type="button"
          ><Trash2 aria-hidden="true" className="h-3.5 w-3.5 text-danger" />Delete account</button>
          <button className="focus-ring inline-flex items-center gap-1.5 rounded px-3 py-2 text-[11px] text-muted hover:bg-hover hover:text-primary disabled:opacity-60" disabled={hosted.signOutBusy} onClick={() => {
            setOpen(false);
            void hosted.signOut();
          }} type="button"><LogOut aria-hidden="true" className="h-3.5 w-3.5" />{hosted.signOutBusy ? 'Signing out…' : 'Sign out'}</button>
        </div>
      </Dialog>
      <Dialog
        description="Permanently delete the hosted identity and billing link for this account."
        dismissable={!hosted.deleteBusy}
        onOpenChange={(next) => {
          if (!hosted.deleteBusy) setDeleteOpen(next);
        }}
        open={deleteOpen}
        role="alertdialog"
        showCloseButton={!hosted.deleteBusy}
        title="Delete Hosted Account?"
      >
        <div className="mt-3 rounded border border-danger bg-danger-surface p-3 text-[11px] leading-5 text-secondary">
          <strong className="text-primary">This cannot be undone.</strong> Active billing is cleaned up before the hosted account is removed. If provider cleanup fails, your account stays signed in so you can retry or contact support.
        </div>
        <p className="mt-3 text-[11px] leading-5 text-secondary">
          Your pixels and documents were never uploaded. Deleting the hosted account does <strong className="text-primary">not</strong> erase open documents, exports, or crash-recovery data in this browser.
        </p>
        <label className="mt-4 block text-[11px] font-medium text-secondary" htmlFor="hosted-delete-confirmation-email">
          Type {hosted.userEmail ?? 'your signed-in email'} to confirm
        </label>
        <input
          autoComplete="off"
          className="focus-ring mt-1.5 h-10 w-full rounded border border-border bg-input px-3 text-[13px] text-primary placeholder:text-muted"
          disabled={hosted.deleteBusy}
          id="hosted-delete-confirmation-email"
          onChange={(event) => setConfirmationEmail(event.target.value)}
          spellCheck={false}
          type="email"
          value={confirmationEmail}
        />
        <Checkbox
          checked={understandsLocalFiles}
          className="mt-3 w-full"
          disabled={hosted.deleteBusy}
          label="I understand local-only documents are not deleted automatically and will remain on this browser."
          onChange={(event) => setUnderstandsLocalFiles(event.target.checked)}
          rowClassName="items-start text-[10px] leading-4 text-secondary [&>input]:mt-0.5"
        />
        {deleteError ? <p className="mt-3 rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" role="alert">{deleteError}</p> : null}
        <button
          className="focus-ring-danger mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded bg-danger-action ring-1 ring-inset ring-danger px-3 text-[11px] font-semibold text-white hover:bg-danger-action-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={hosted.deleteBusy || !emailMatches || !understandsLocalFiles}
          onClick={() => void confirmDeletion()}
          type="button"
        >
          {hosted.deleteBusy ? <span aria-hidden="true" className="inline-flex h-4 w-4 items-center justify-center"><EnergyMark view={WORKING_VIEW} ask={false} /></span> : <Trash2 aria-hidden="true" className="h-4 w-4" />}
          {hosted.deleteBusy ? 'Deleting hosted account…' : 'Permanently delete hosted account'}
        </button>
      </Dialog>
    </>
  );
}
