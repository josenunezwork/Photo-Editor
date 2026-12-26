import { useEffect, useRef, useState } from 'react';

import { Check, Copy } from 'lucide-react';

import { APP_NAME, APP_SHORT_NAME, APP_TAGLINE } from '@/lib/brand';
import { BRAND_MEDIUM } from '@/lib/brandDrawingDetailed';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import {
  requestServiceWorkerUpdateReload,
  useServiceWorkerUpdateStore,
} from '@/lib/platform/swUpdate';
import { isDesktopAccountsHost } from '@/ui/dialogs/accounts/settingsEntry';
import { Dialog } from '@/ui/primitives';
import { BrandMark } from '@/ui/primitives/BrandMark';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DIALOG_CANCEL_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS } from '@/ui/primitives/dialogParts';

type CopyState = 'idle' | 'copied' | 'failed';

const COPY_LABEL: Record<CopyState, string> = {
  idle: 'Copy version',
  copied: 'Version copied',
  failed: "Couldn't copy",
};

const COPY_BUTTON_TEXT: Record<CopyState, string> = {
  idle: 'Copy',
  copied: 'Copied',
  failed: "Couldn't copy",
};

const NOTICE_LINK_CLASS = 'focus-ring rounded text-primary underline underline-offset-2';

function formatAboutVersionLine(appVersion: string, buildSha: string): string {
  const version = appVersion.trim();
  const sha = buildSha.trim();
  if (!version || version === '0.0.0') {
    return sha ? `Development build · ${sha}` : 'Development build';
  }
  return `v${version} · build ${buildSha}`;
}

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const desktop = isDesktopAccountsHost(getPlatformHost());
  const updateReady = useServiceWorkerUpdateStore((state) => state.updateReady);
  const reloading = useServiceWorkerUpdateStore((state) => state.reloading);
  const versionLine = formatAboutVersionLine(__APP_VERSION__, __BUILD_SHA__);
  // Focus lands on the dialog body rather than a button so opening the dialog
  // never triggers a button tooltip or a stray focus ring over the content.
  const bodyRef = useRef<HTMLDivElement>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');

  useEffect(() => {
    if (!open) {
      setCopyState('idle');
      return;
    }
    if (copyState === 'idle') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 1500);
    return () => window.clearTimeout(timer);
  }, [copyState, open]);

  const copyVersion = async () => {
    try {
      await navigator.clipboard.writeText(versionLine);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  const label = COPY_LABEL[copyState];
  const footer = (
    <button
      className={DIALOG_CANCEL_BUTTON_CLASS}
      onClick={() => onOpenChange(false)}
      type="button"
    >
      Close
    </button>
  );

  return (
    <Dialog
      footer={footer}
      initialFocusRef={bodyRef}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={desktop ? 'A photo editor' : APP_TAGLINE}
      title={desktop ? `About ${APP_SHORT_NAME}` : `About ${APP_NAME}`}
      titleLeading={<BrandMark className="-mx-1.5" detail={BRAND_MEDIUM} size={44} />}
    >
      <div className="space-y-4 outline-none" data-about-body="true" ref={bodyRef} tabIndex={-1}>
        <p className="text-[13px] leading-5 text-secondary">
          Blend modes, color tools, filters and selections follow GIMP&apos;s behavior, and adjustments stay editable.
        </p>
        <div className="flex items-center justify-between gap-3 rounded-floating bg-control-fill px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className={DIALOG_SECTION_LABEL_CLASS}>Version</div>
            <div
              className="mt-0.5 select-text break-words text-[12px] font-medium leading-4 tabular-nums text-primary"
              data-about-version="true"
              title={versionLine}
            >
              {versionLine}
            </div>
          </div>
          <button
            aria-label={label}
            className={
              'btn btn-ghost focus-ring mo-press inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium ' +
              'text-secondary transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro ' +
              'hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11'
            }
            onClick={() => void copyVersion()}
            type="button"
          >
            {copyState === 'copied' ? (
              <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" strokeWidth={2} />
            ) : (
              <Copy aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
            )}
            <span>{COPY_BUTTON_TEXT[copyState]}</span>
          </button>
        </div>
        <p className="text-[12px] leading-4 text-secondary">Open source under the MIT License.</p>
        <p className="text-[12px] leading-4 text-secondary" data-about-raw-notice="true">
          Camera RAW photos are read with{' '}
          <a className={NOTICE_LINK_CLASS} href="https://github.com/pedrocr/rawloader" rel="noreferrer" target="_blank">rawloader</a>
          , used under the{' '}
          <a className={NOTICE_LINK_CLASS} href="https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html" rel="noreferrer" target="_blank">GNU LGPL 2.1</a>.
        </p>
        {/* The button's own name changes too, but a renamed button is not announced. */}
        <p className="sr-only" role="status">{copyState === 'idle' ? '' : label}</p>
        {!desktop && updateReady ? (
          <div className="flex items-center justify-between gap-3 rounded-floating bg-control-fill px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className={DIALOG_SECTION_LABEL_CLASS}>Update ready</div>
              <div className="mt-0.5 text-[12px] leading-4 text-secondary">
                A new version is ready to load.
              </div>
            </div>
            <button
              className={
                'btn btn-solid focus-ring mo-press inline-flex min-h-7 shrink-0 items-center justify-center rounded border border-action-border bg-action px-2.5 text-[12px] font-medium ' +
                'text-on-action transition-[color,background-color,transform] duration-[var(--motion-fast)] ease-pro ' +
                'hover:bg-action-hover [@media(pointer:coarse)]:min-h-11'
              }
              disabled={reloading}
              onClick={() => {
                onOpenChange(false);
                requestServiceWorkerUpdateReload();
              }}
              type="button"
            >
              <SteadyLabel busy={reloading} rest="Reload to Update" working="Saving…" />
            </button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
