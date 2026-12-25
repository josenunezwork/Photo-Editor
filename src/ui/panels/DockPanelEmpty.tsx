import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Spot, type SpotName } from '@/ui/primitives/Spot';

/**
 * The one empty look for the dock panels: picture, title, what appears here, one action. A panel with room for it
 * names a 72 px spot; the short ones (Navigator, Scopes, Channels) keep a 20 px icon, and History at three rows only words.
 */
export function DockPanelEmpty({ action, body, compact = false, icon: Icon, spot, title }: {
  action?: ReactNode;
  body: string;
  /** For a list that can be only 130 px tall (Layers above Adjust): the picture must not push the words out of view. */
  compact?: boolean;
  title: string;
} & ({ icon: LucideIcon; spot?: undefined } | { icon?: undefined; spot?: SpotName })) {
  return (
    <div className={`flex flex-col items-center justify-center px-3 text-center ${compact ? 'py-2' : 'py-6'}`}>
      {spot ? <Spot className={`text-secondary ${compact ? 'mb-2' : 'mb-3'}`} name={spot} size={compact ? 64 : 72} /> : Icon ? <Icon aria-hidden="true" className="mb-2 h-5 w-5 text-muted" /> : null}
      <div className="text-[13px] font-medium text-primary">{title}</div>
      <div className="mt-1 max-w-[220px] text-[11px] leading-4 text-muted [text-wrap:balance]">{body}</div>
      {/* One button size whichever panel supplies it. */}
      {action ? <div className="mt-3 flex flex-wrap justify-center gap-1.5 [&>button]:min-h-7 [&>button]:px-3 [&>button]:text-[12px]">{action}</div> : null}
    </div>
  );
}
