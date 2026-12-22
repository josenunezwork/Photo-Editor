import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Fragment } from 'react';

import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { shortenName } from '@/lib/shell/copyFormat';
import { MenuReasonTip } from '@/ui/primitives/menuParts';
import {
  MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, REFUSED_ROW_PROPS,
} from '@/ui/primitives/menuStyles';

import { DOCUMENT_TAB_MENU_COPY as COPY } from './documentTabStripCopy';

const ITEM = `${MENU_ROW_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;

export interface DocumentTabMenuVisit { readonly tabId: string; readonly x: number; readonly y: number }

/** A tab's right-click menu, opened where the pointer was. Every close row hands its tabs to the strip's own close. */
export function DocumentTabMenu({ visit, tabs, unsaved, canAdd, project, onClose, onDuplicate, onShowProject, onDismiss }: {
  visit: DocumentTabMenuVisit;
  tabs: readonly DocumentTabSummary[];
  unsaved: (tab: DocumentTabSummary) => boolean;
  canAdd: boolean;
  project?: { readonly id: string; readonly name: string };
  onClose: (tabIds: readonly string[], onlySaved?: boolean) => void;
  onDuplicate?: () => void;
  onShowProject: (projectId: string) => void;
  onDismiss: () => void;
}) {
  const at = tabs.findIndex((tab) => tab.id === visit.tabId);
  const tab = tabs[at];
  if (!tab) return null;
  const others = tabs.filter((other) => other !== tab).map((other) => other.id);
  const right = tabs.slice(at + 1).map((other) => other.id);
  const saved = tabs.filter((other) => !unsaved(other)).map((other) => other.id);
  const rows: { label: string; run: () => void; refusal?: string | null; startsGroup?: boolean }[] = [
    { label: COPY.close, run: () => onClose([tab.id]) },
    { label: COPY.closeOthers, run: () => onClose(others), refusal: others.length ? null : COPY.noOthers },
    { label: COPY.closeRight, run: () => onClose(right), refusal: right.length ? null : COPY.noneRight },
    { label: COPY.closeSaved, run: () => onClose(saved, true), refusal: saved.length ? null : COPY.noneSaved },
  ];
  if (onDuplicate) rows.push({ label: COPY.duplicate, run: onDuplicate, refusal: canAdd ? null : documentTabLimitMessage(), startsGroup: true });
  if (project) rows.push({ label: COPY.showInProject(shortenName(project.name, 24)), run: () => onShowProject(project.id), startsGroup: !onDuplicate });
  return (
    <DropdownMenu.Root modal={false} onOpenChange={(open) => { if (!open) onDismiss(); }} open>
      <DropdownMenu.Trigger asChild>
        <span aria-hidden="true" className="pointer-events-none fixed h-0 w-0" style={{ left: visit.x, top: visit.y }} tabIndex={-1} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content {...MENU_PLACEMENT} align="start" aria-label={COPY.label(tab.title)} aria-labelledby={undefined}
          className={'min-w-44 ' + MENU_SURFACE_CLASS} data-document-tab-menu=""
          // The strip restores focus: the trigger is a point, not a control.
          onCloseAutoFocus={(event) => event.preventDefault()}>
          {rows.map(({ label, run, refusal, startsGroup }) => (
            <Fragment key={label}>
              {startsGroup ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
              <MenuReasonTip reason={refusal}>
                <DropdownMenu.Item aria-label={refusal ? `${label}, unavailable: ${refusal}` : undefined} className={ITEM}
                  onSelect={(event) => { if (refusal) event.preventDefault(); else run(); }}
                  {...(refusal ? REFUSED_ROW_PROPS : {})}>{label}</DropdownMenu.Item>
              </MenuReasonTip>
            </Fragment>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
