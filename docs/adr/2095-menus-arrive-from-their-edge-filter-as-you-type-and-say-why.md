# ADR 2095 — Menus arrive from their edge, filter as you type, and say why a row is off

Decided by the menus lane of UI round 2 under the owner's delegation. Amends the menu lines of `docs/DESIGN_SYSTEM.md`.

- **Motion.** A menu or select list slides 6 px out of the edge it hangs from over `--mo-enter` and fades out over
  `--mo-exit`; before, it grew from its corner over 120 ms. From the keyboard it is there at once, as before. A menu that
  takes over from its neighbour in the menu bar replaces it with no motion. A row's highlight changes at once.
- **Filter.** A menu or select list of more than 12 rows has a "Type to filter" line. Typing narrows the list, and in a
  menu it also finds the commands inside submenus. Focus stays on the rows, so the pointer, the arrow keys and hover
  previews work as they did. Escape clears the filter first, then closes. Shorter lists keep plain type-ahead.
- **Unavailable rows.** The reason is written under the label, once for neighbouring rows that share it; the other rows
  keep it in their tooltip. A row that is off can therefore be taller than 28 px.
- **Columns.** One leading gutter holds the icon, or the tick where there is no icon. Shortcuts are key caps. A row may
  carry a small picture (`picture`, `pictureSide` on `DropdownItem` and `SelectOption`).
- **Submenus.** A diagonal move toward an open submenu keeps it open for as long as the pointer keeps heading there.
