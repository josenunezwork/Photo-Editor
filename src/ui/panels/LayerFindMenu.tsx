import { forwardRef } from 'react';
import clsx from 'clsx';

import type { LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { countNoun } from '@/lib/shell/copyFormat';
import type { LayerColorFilter } from '@/model/Document';
import { SlidersHorizontal } from '@/ui/icons/startupIcons';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { Dropdown, type DropdownItem } from '@/ui/primitives/Dropdown';
import {
  LAYER_WORKFLOW_FILTER_COPY as COPY,
  LAYER_WORKFLOW_LOCK_OPTIONS,
  LAYER_WORKFLOW_MASK_OPTIONS,
  LAYER_WORKFLOW_TYPE_OPTIONS,
  LAYER_WORKFLOW_VISIBILITY_OPTIONS,
} from './layerWorkflowFilterCopy';

interface LayerFindMenuProps {
  readonly filters: LayerWorkflowFilters;
  readonly onFilters: (filters: LayerWorkflowFilters) => void;
  readonly color: LayerColorFilter;
  readonly colors: ReadonlyArray<{ readonly value: LayerColorFilter; readonly label: string; readonly color: string | null }>;
  readonly colorCounts: Readonly<Record<LayerColorFilter, number>>;
  readonly onColor: (color: LayerColorFilter) => void;
  /** Filters set in this menu, so not the typed search. */
  readonly filterCount: number;
  /** A search or a filter is on. */
  readonly active: boolean;
  readonly matchCount: number;
  readonly selectedCount: number;
  /** Selected layers the results leave out; the row that brings them back is there only for them. */
  readonly hiddenSelectedCount: number;
  readonly disabled: boolean;
  readonly stackText: string;
  readonly onCollect: (kind: 'select' | 'add') => void;
  readonly onReviewSelected: () => void;
  readonly onClear: () => void;
}

/** Everything Find offers beside the field and the results. */
export const LayerFindMenu = forwardRef<HTMLButtonElement, LayerFindMenuProps>(function LayerFindMenu(props, ref) {
  const { active, color, colorCounts, colors, disabled, filterCount, filters, hiddenSelectedCount, matchCount, onClear, onCollect, onColor, onFilters, onReviewSelected, selectedCount, stackText } = props;
  const choice = <K extends keyof LayerWorkflowFilters>(
    label: string, key: K, options: ReadonlyArray<{ readonly value: LayerWorkflowFilters[K]; readonly label: string }>,
  ): DropdownItem => {
    const current = options.find((option) => option.value === filters[key]);
    return {
      label: !current || current.value === 'all' ? label : label + ': ' + current.label,
      children: options.map((option) => ({
        label: option.label, checked: option.value === filters[key], onSelect: () => onFilters({ ...filters, [key]: option.value }),
      })),
    };
  };
  const collectRefusal = !active ? COPY.collectNeedsFilter : matchCount === 0 ? COPY.collectNothing : undefined;
  const items: DropdownItem[] = [
    { label: COPY.selectMatches, disabled: Boolean(collectRefusal), disabledReason: collectRefusal, onSelect: () => onCollect('select') },
    { label: COPY.addMatches, disabled: Boolean(collectRefusal), disabledReason: collectRefusal, onSelect: () => onCollect('add') },
    ...(hiddenSelectedCount > 0
      ? [{ label: 'Show ' + countNoun(hiddenSelectedCount, 'selected layer') + ' left out here', onSelect: onClear }] : []),
    { label: COPY.reviewSelected, disabled: selectedCount === 0, disabledReason: COPY.reviewNothing, managesFocusOnClose: true, onSelect: onReviewSelected },
    { label: '-', groupLabel: COPY.group },
    choice(COPY.type, 'layerType', LAYER_WORKFLOW_TYPE_OPTIONS),
    choice(COPY.visibility, 'visibility', LAYER_WORKFLOW_VISIBILITY_OPTIONS),
    choice(COPY.lock, 'lock', LAYER_WORKFLOW_LOCK_OPTIONS),
    choice(COPY.mask, 'mask', LAYER_WORKFLOW_MASK_OPTIONS),
    {
      label: color === 'all' ? COPY.label : COPY.label + ': ' + (colors.find((entry) => entry.value === color)?.label ?? color),
      children: colors.map((entry) => ({
        label: entry.label + ' (' + colorCounts[entry.value].toString() + ')',
        checked: entry.value === color,
        icon: entry.color
          ? <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: entry.color }} />
          : <span aria-hidden="true" className="h-3.5 w-3.5 rounded-sm border border-dashed border-muted" />,
        onSelect: () => onColor(entry.value),
      })),
    },
    { label: '-' },
    { label: COPY.clear, disabled: !active, disabledReason: COPY.clearNothing, onSelect: onClear },
  ];
  const label = COPY.menu + (filterCount > 0 ? ', ' + countNoun(filterCount, 'filter') + ' on' : '');
  return <Dropdown align="end" items={items} triggerDisabled={disabled} triggerDisabledLabel={COPY.menuUnavailable}
    triggerTooltip={disabled ? COPY.menuUnavailable : <>{label}<br />{stackText}</>}
    trigger={<button aria-label={label} className={clsx(BUTTON_ICON, filterCount > 0 && '!bg-accent-surface-strong !text-primary')}
      data-layer-find-menu="true" ref={ref} type="button">
      <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
    </button>} />;
});
