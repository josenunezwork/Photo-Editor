# Using GIMPshop Web with assistive technology

GIMPshop Web is designed to keep application controls reachable by keyboard and to label interactive controls. This chapter describes the supported paths and their limits; visual image editing still requires judging the image itself.

## Start with the browser and workspace

Use your browser’s current accessibility support and preferred assistive technology. In Preferences, choose an appearance and workspace arrangement that make controls easier to find. The editor responds to reduced-motion preferences by avoiding motion where that preference applies.

## Navigate with the keyboard

Press `Tab` and `Shift+Tab` to move through interactive controls. Menus, dialogs, panels, and the command palette support keyboard navigation. Use `Cmd/Ctrl+K` to find a command by name; **Help ▸ Keyboard Shortcuts** presents the current generated keyboard map.

Use `Escape` to cancel a temporary canvas interaction or dismiss the active surface. A dialog should retain focus while it is open and return focus to its opener when it closes. If a key is being used in a text field or focused value control, that control owns the key.

## Work with the editor

The toolbar identifies tools and their shortcuts. Dock panels expose their controls through ordinary keyboard focus; the Layers panel presents structured layer controls, and the History panel offers selectable history states. The canvas is labelled as a workspace, but an accessible label is not a textual description of the image pixels.

Use tooltips, visible labels, command availability messages, and notifications to understand control state. Do not rely on colour alone: state indicators are paired with labels, borders, or icons in the application UI.

## Known limits

The editor cannot turn an arbitrary image into a complete spoken description. Fine retouching, colour matching, visual comparison, and canvas geometry may need a sighted review or another image-description workflow. Browser, operating-system, zoom, screen-reader, and GPU differences can affect the experience; test the actual workflow you intend to use.

Report the command, focused control, browser, assistive technology, and expected versus observed outcome when an accessibility path fails. That information makes a defect reproducible.
