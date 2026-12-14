import { useEffect, useRef, useState } from 'react';

import { Check, Copy } from 'lucide-react';

import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { isDesktopAccountsHost } from '@/ui/dialogs/accounts/settingsEntry';
import { Dialog, IconButton, Tooltip } from '@/ui/primitives';

type CopyState = 'idle' | 'copied' | 'failed';

const COPY_LABEL: Record<CopyState, string> = { idle: 'Copy version', copied: 'Version copied', failed: "Couldn't copy" };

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
  const versionLine = formatAboutVersionLine(__APP_VERSION__, __BUILD_SHA__);
  // TooltipIconButton does not forward refs (React 18), so the same Tooltip +
  // IconButton composition is spelled out here for initialFocusRef to reach the button.
  const copyRef = useRef<HTMLButtonElement>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');

  useEffect(() => {
    if (copyState === 'idle') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 1500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const copyVersion = async () => {
    try {
      await navigator.clipboard.writeText(versionLine);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  const label = COPY_LABEL[copyState];
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={desktop ? 'About GIMPshop' : 'About GIMPshop Web'} initialFocusRef={copyRef}>
      <div className="space-y-3 text-[12px] leading-5 text-secondary">
        <div>
          <div className="text-[15px] font-semibold text-primary">{desktop ? 'GIMPshop' : 'GIMPshop Web'}</div>
          <div className="text-[11px] text-muted">{desktop ? 'A photo editor' : 'A photo editor that runs in your browser'}</div>
          <div className="mt-1 flex items-center gap-1">
            <span className="numeric text-[10px] text-muted">{versionLine}</span>
            <Tooltip content={label} side="bottom">
              <IconButton className="h-6 w-6" label={label} onClick={() => void copyVersion()} ref={copyRef} size="sm">
                {copyState === 'copied' ? <Check aria-hidden="true" className="h-3 w-3" /> : <Copy aria-hidden="true" className="h-3 w-3" />}
              </IconButton>
            </Tooltip>
          </div>
        </div>
        <p>
          Blend modes, colour tools, filters and selections follow GIMP's behaviour, and adjustments stay editable.
        </p>
      </div>
    </Dialog>
  );
}
