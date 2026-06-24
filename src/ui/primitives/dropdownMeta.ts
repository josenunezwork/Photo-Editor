export interface DropdownItemDisabledMeta {
  ariaLabel: string | undefined;
  reasonLabel: string | null;
}

export function dropdownItemDisabledMeta(
  label: string,
  disabled: boolean | undefined,
  disabledReason: string | undefined,
): DropdownItemDisabledMeta {
  if (!disabled) {
    return {
      ariaLabel: undefined,
      reasonLabel: null,
    };
  }

  const reason = disabledReason?.trim();

  if (!reason) {
    return {
      ariaLabel: label + ', unavailable',
      reasonLabel: null,
    };
  }

  return {
    ariaLabel: label + ', unavailable: ' + reason,
    reasonLabel: reason,
  };
}
