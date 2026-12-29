import { useRef, useState } from 'react';
import type { ChangedPreset } from '@/lib/library/projectExportSettings';
import type { BatchExportSettings } from '@/lib/library/batchExportSettings';
import { BAND_LINE_PACKED, SECONDARY } from '@/ui/projects/projectButtonStyles';
import { lastUsedElsewhere } from './projectExportStart';
import { presetChangeInWords, settingsInWords } from './exportSettingsWords';

const NOTE_CLASS = 'rounded-floating bg-control-fill px-3 py-2 text-[12px] leading-4 text-primary';

/**
 * "Last used in …", for a project that has no export settings of its own. Only this press takes another project's
 * settings over, and the line names all of them first. `band`: one line under the status band.
 */
export function LastUsedExportOffer({ projectId, onUse, band = false }: {
  readonly projectId: string;
  readonly onUse: (settings: BatchExportSettings) => void;
  readonly band?: boolean;
}) {
  const [used, setUsed] = useState<ReturnType<typeof lastUsedElsewhere>>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const offer = used ?? lastUsedElsewhere(projectId);
  if (!offer) return null;
  const { from } = offer;
  const words = `${used ? 'Now using the settings' : band ? 'Export settings last used' : 'Last used'} ${from ? `${used ? 'from' : 'in'} ${from}` : `${used ? 'last used ' : ''}on this device`}: ${settingsInWords(offer.settings)}`;
  return (
    <div className={band ? BAND_LINE_PACKED : `${NOTE_CLASS} flex items-center justify-between gap-3`} data-last-used-export="true">
      <p className={band ? 'min-w-0 truncate' : 'min-w-0 break-words focus:outline-none'} ref={line} tabIndex={-1} title={band ? words : undefined}>{words}</p>
      {used ? null : <button className={SECONDARY} type="button" onClick={() => {
        // The button goes with its press; the line that says what now counts takes the focus.
        if (!band) { setUsed(offer); line.current?.focus(); }
        onUse(offer.settings);
      }}>Use These</button>}
    </div>
  );
}

/** Why one press did not export: what is different about this project's presets. */
export function ChangedPresetsNote({ changed, several }: { readonly changed: readonly ChangedPreset[]; readonly several: boolean }) {
  // With fewer than two left the export uses the window's settings, so how the one left changed says nothing.
  const shown = several ? changed : changed.filter(change => !change.now);
  if (shown.length === 0) return null;
  return (
    <div className={`${NOTE_CLASS} grid gap-1`} data-changed-presets="true" role="status">
      <p className="font-medium">{several ? 'Look over the presets before you export' : 'This now exports once, with the settings below'}</p>
      {shown.map((change, index) => <p className="break-words" key={change.now?.id ?? change.before?.id ?? index}>{presetChangeInWords(change)}</p>)}
    </div>
  );
}
