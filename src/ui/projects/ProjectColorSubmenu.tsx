import type { ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';

import type { ProjectColorTag } from '@/lib/library/types';

import { PROJECT_CARD_COPY, projectColorOptionLabel } from './projectCardCopy';
import { PROJECT_COLOR_HEX, PROJECT_COLOR_TAGS } from './projectColor';

const SUB_CONTENT = 'z-50 min-w-[152px] overflow-hidden floating-material rounded-floating border border-border bg-panel-raised p-1 text-[12px] text-primary shadow-xl shadow-black/30';

/**
 * The Color Label submenu shared by a project card's actions menu and the project page's Project
 * options: the eight colours and No Color Label as one radio group, the current one checked.
 * `itemAttributes` gives each choice (`null` is No Color Label) the name and `data-*` hooks its
 * surface has always carried.
 */
export function ProjectColorSubmenu({ colorTag, onColor, trigger, triggerClassName, itemClassName, itemAttributes }: {
  colorTag: ProjectColorTag | null | undefined;
  onColor: (colorTag: ProjectColorTag | null) => void;
  trigger: ReactNode;
  triggerClassName: string;
  itemClassName: string;
  itemAttributes: (colorTag: ProjectColorTag | null) => Record<string, string | undefined>;
}) {
  const indicator = (
    <DropdownMenu.ItemIndicator className="ml-auto inline-flex items-center text-primary">
      <Check aria-hidden="true" className="h-3.5 w-3.5" />
    </DropdownMenu.ItemIndicator>
  );
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={triggerClassName}>{trigger}</DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent className={SUB_CONTENT}>
          <DropdownMenu.RadioGroup
            onValueChange={(value) => onColor(PROJECT_COLOR_TAGS.find((tag) => tag === value) ?? null)}
            value={colorTag ?? 'none'}
          >
            {PROJECT_COLOR_TAGS.map((tag) => (
              <DropdownMenu.RadioItem className={itemClassName + ' gap-2'} key={tag} value={tag} {...itemAttributes(tag)}>
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PROJECT_COLOR_HEX[tag] }} />
                {projectColorOptionLabel(tag)}
                {indicator}
              </DropdownMenu.RadioItem>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.RadioItem className={itemClassName} value="none" {...itemAttributes(null)}>
              {PROJECT_CARD_COPY.noColorLabel}
              {indicator}
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}
