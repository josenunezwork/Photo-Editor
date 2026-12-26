import { useState } from 'react';

import { CreditCard, LogOut, ShieldCheck, User } from 'lucide-react';
import { Sparkles, Trash2 } from '@/ui/icons/startupIcons';

import { Checkbox } from '@/ui/primitives/Checkbox';
import { Dialog } from '@/ui/primitives/Dialog';

import { useHostedAccess } from './HostedAccessContext';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';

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
        className="btn btn-quiet focus-ring mo-press mr-2 inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-transparent bg-button-fill px-2 text-[11px] font-medium text-primary hover:bg-button-fill-hover"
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
        icon={User}
        open={open}
        title="Hosted Account"
      >
        <div className="flex items-center justify-between rounded border border-border bg-input px-3 py-3">
          <div>
            <div className="text-[12px] font-medium">{paid ? 'Pro access' : 'Free active seat'}</div>
            <div className="mt-0.5 text-[11px] text-muted">{paid ? 'Guaranteed admission' : `${hosted.grant.activeFreeSeats} of ${hosted.grant.freeSeatLimit} free seats active`}</div>
          </div>
          <span className="rounded-full bg-accent-muted px-2 py-1 text-[11px] font-semibold text-accent-hover">{paid ? 'PAID' : 'FREE'}</span>
        </div>
        {accountError ? <p className="mt-3 rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" role="alert">{accountError}</p> : null}
        <button
          className="btn btn-solid focus-ring mo-press mt-4 inline-flex h-9 w-full items-center justify-center gap-2 rounded bg-action px-3 text-[11px] font-medium text-on-action hover:bg-action-hover"
          disabled={hosted.billingBusy !== null}
          onClick={() => {
            setAccountStaleError(null);
            void (paid ? hosted.openBillingPortal() : hosted.startCheckout());
          }}
          type="button"
        >
          {hosted.billingBusy ? <span aria-hidden="true" className="inline-flex h-4 w-4 items-center justify-center"><BusyMark size={16} /></span> : <CreditCard aria-hidden="true" className="h-4 w-4" />}
          {paid ? 'Manage subscription' : 'Review Pro options'}
        </button>
        {!paid ? <p className="mt-2 text-[11px] leading-4 text-muted">The current price, taxes, and renewal terms are shown by Stripe before you pay.</p> : null}
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <button
            className="focus-ring inline-flex items-center gap-1.5 rounded px-3 py-2 text-[11px] text-primary hover:bg-danger-surface disabled:opacity-dim"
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
          <button className="btn btn-ghost focus-ring mo-press inline-flex items-center gap-1.5 rounded px-3 py-2 text-[11px] font-medium text-muted hover:bg-button-fill hover:text-primary" disabled={hosted.signOutBusy} onClick={() => {
            setOpen(false);
            void hosted.signOut();
          }} type="button"><LogOut aria-hidden="true" className="h-3.5 w-3.5" /><SteadyLabel busy={hosted.signOutBusy} rest="Sign out" working="Signing out…" /></button>
        </div>
      </Dialog>
      <Dialog
        description="This deletes your account and ends a paid subscription at once."
        dismissable={!hosted.deleteBusy}
        onOpenChange={(next) => {
          if (!hosted.deleteBusy) setDeleteOpen(next);
        }}
        icon={User}
        open={deleteOpen}
        role="alertdialog"
        showCloseButton={!hosted.deleteBusy}
        title="Delete Your Account?"
      >
        {/* What the server really deletes and keeps: supabase/functions/delete-account and docs/HOSTED_DEPLOYMENT.md, "Backups and recovery". */}
        <div className="mt-3 rounded border border-danger bg-danger-surface p-3 text-[11px] leading-5 text-secondary">
          <strong className="text-primary">This cannot be undone.</strong> If you used Cloud backup, its copies are deleted too, photos included. First download any project that is only there.
        </div>
        <p className="mt-3 text-[11px] leading-5 text-secondary">
          Work in this browser stays: projects, open photos and recovery copies. To open it later you need a new account. The service’s own backups still hold your email address and the names, notes and small previews of backed-up projects for a while.
        </p>
        <label className="mt-4 block text-[11px] font-medium text-secondary" htmlFor="hosted-delete-confirmation-email">
          Type {hosted.userEmail ?? 'your signed-in email'} to confirm
        </label>
        <input
          autoComplete="off"
          className={TEXT_FIELD_CLASS.dialog + ' mt-1.5'}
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
          label="I understand that Cloud backup copies are deleted and the work in this browser stays."
          onChange={(event) => setUnderstandsLocalFiles(event.target.checked)}
          rowClassName="items-start text-[11px] leading-4 text-secondary [&>input]:mt-0.5"
        />
        {deleteError ? <p className="mt-3 rounded border border-danger bg-danger-surface px-2 py-1.5 text-[11px] leading-4 text-primary" role="alert">{deleteError}</p> : null}
        <button
          className="btn btn-solid btn-danger focus-ring-danger mo-press mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded bg-danger-action px-3 text-[11px] font-medium text-white hover:bg-danger-action-hover"
          disabled={hosted.deleteBusy || !emailMatches || !understandsLocalFiles}
          onClick={() => void confirmDeletion()}
          type="button"
        >
          {hosted.deleteBusy ? <span aria-hidden="true" className="inline-flex h-4 w-4 items-center justify-center"><BusyMark size={16} /></span> : <Trash2 aria-hidden="true" className="h-4 w-4" />}
          <SteadyLabel busy={hosted.deleteBusy} rest="Delete Account" working="Deleting account…" />
        </button>
      </Dialog>
    </>
  );
}
