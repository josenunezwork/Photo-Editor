import type { ReactNode } from 'react';

import * as DropdownMenu from '@radix-ui/react-dropdown-menu';

import type { ProjectColorTag } from '@/lib/library/types';

import { MenuCheck } from '@/ui/primitives/menuParts';
import { MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS, SUBMENU_PLACEMENT } from '@/ui/primitives/menuStyles';
import { useSubmenu } from '@/ui/primitives/useSubmenu';

import { PROJECT_CARD_COPY, projectColorOptionLabel } from './projectCardCopy';
import { PROJECT_COLOR_HEX, PROJECT_COLOR_TAGS } from './projectColor';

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
  const submenu = useSubmenu();
  return (
    <DropdownMenu.Sub {...submenu.rootProps}>
      <DropdownMenu.SubTrigger className={triggerClassName}>{trigger}</DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent {...SUBMENU_PLACEMENT} {...submenu.contentProps} className={'min-w-[160px] ' + MENU_SURFACE_CLASS}>
          <DropdownMenu.RadioGroup
            onValueChange={(value) => onColor(PROJECT_COLOR_TAGS.find((tag) => tag === value) ?? null)}
            value={colorTag ?? 'none'}
          >
            {PROJECT_COLOR_TAGS.map((tag) => (
              <DropdownMenu.RadioItem className={itemClassName} key={tag} value={tag} {...itemAttributes(tag)}>
                <MenuCheck on={colorTag === tag} />
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PROJECT_COLOR_HEX[tag] }} />
                {projectColorOptionLabel(tag)}
              </DropdownMenu.RadioItem>
            ))}
            <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} />
            <DropdownMenu.RadioItem className={itemClassName} value="none" {...itemAttributes(null)}>
              <MenuCheck on={!colorTag} />
              {PROJECT_CARD_COPY.noColorLabel}
            </DropdownMenu.RadioItem>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}
