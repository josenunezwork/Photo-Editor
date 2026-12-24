import { DialogWait } from '@/ui/primitives/Waiting';

/** The accounts dialog's place while its code loads, shared by the three controls that open it. */
export function AccountsDialogWait({ onClose }: Readonly<{ onClose: () => void }>) {
  return <DialogWait name="accounts" shape={{ widthClass: 'w-[min(720px,calc(100vw-24px))]', rows: 5, title: null }} onClose={onClose} />;
}
