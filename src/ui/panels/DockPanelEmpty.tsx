import type { LucideIcon } from 'lucide-react';

/** The one empty look for the small dock panels, set like History's and Adjust's: icon, title, what appears here. */
export function DockPanelEmpty({ body, icon: Icon, title }: { body: string; icon: LucideIcon; title: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-3 py-6 text-center">
      <Icon aria-hidden="true" className="mb-2 h-5 w-5 text-muted" />
      <div className="text-[12px] font-medium text-secondary">{title}</div>
      <div className="mt-1 max-w-[220px] text-[11px] leading-4 text-muted">{body}</div>
    </div>
  );
}
