# Keyboard, screen reader and other help

What works without a mouse, what a screen reader is told, and where the limits are.

## Set it up first

| You need | Do this |
| --- | --- |
| Less movement on the screen | Turn on "reduce motion" in your computer's settings. The app follows it: no sliding, no fading, and the outline of a selection stands still |
| A darker or lighter app | **View ▸ Appearance**: dark, light, or like the computer |
| Larger text | Use your browser's zoom |
| High contrast | The Windows high contrast setting works; the control you are on keeps a clear outline |

Nothing is told by color alone. A state that matters is also written in words.

## Get around with the keyboard

- The first **Tab** stops are links that jump: **Skip to canvas**, **Skip to tools**, **Skip to panels**, and **Skip to Ask** while Ask is open.
- ⌘K (Ctrl+K on Windows) reaches every command by name. If you cannot find a button, this is the quickest way.
- `?` lists all keys.

| Where | Keys |
| --- | --- |
| Tools | One Tab stop. ↑ and ↓ move, Enter takes the tool. Or press its letter |
| Layers | One Tab stop. ↑ and ↓ change the layer, ⇧ with them selects several, Space adds one. → goes to the row's buttons, Esc comes back |
| | Enter or F2 renames, ⇧F10 opens the menu of the layer |
| History | ↑ and ↓ move through the steps, Enter goes to one |
| Sliders | Arrows change by one, ⇧ and arrows by ten, Home and End go to the ends |
| Looks | Arrows show each one on the photo, Enter keeps it, Esc puts the photo back |
| Open photos | ← and → change tabs, Delete closes one |
| Windows | Tab stays inside, Esc closes |

## Edit without a mouse

| To | Do this |
| --- | --- |
| Move a layer or the selected part | `V`, then the arrows. ⇧ makes it 10 pixels |
| Set its place, size or turn in numbers | **Position & transform** in the **Adjust** panel |
| Crop | `C`, set the shape in the tool's settings, move the frame with the arrows, Enter |
| Select a rectangle or an ellipse in numbers | `M`, then **Exact size…** in the tool's settings |
| Select the subject, a color, or everything | **Select ▸ Subject**, **Color Range…**, ⌘A |
| Change the size of the photo | **Image ▸ Image Size…** and **Canvas Size…** |
| Compare | `Y`, then ← and → move the line |
| Describe the change in words | ⌘/ opens [Ask](ask.md). It shows a draft; **Keep** applies it |

**Not possible with the keyboard:** drawing freely with a brush, an eraser or a lasso. For cleaning a small spot, select it in numbers and
use **Edit ▸ Content-Aware Fill**, or ask for it in Ask.

## What a screen reader hears

- The tool you change to, and what undo and redo did, such as "Undid Brush stroke".
- Long work, by name, while it runs.
- Messages: errors at once, everything else when the reader is free. F8 goes to them, and back.
- The step or look you are trying, and that the photo is not changed yet.
- For a layer: its name, whether it is hidden or locked, and its place after you move it.

The photo itself is not described. Ask can tell you what is in it if you ask; see what is then sent in
[Performance and privacy](performance-and-privacy.md#what-leaves-your-device).

The app gives its names and states to the system in the standard way. It has not been tested with every screen reader. If
something is read wrongly, please open an issue in the project on GitHub.

## Is my picture easy to read?

The **Contrast** line in the **Color** panel tells you whether text in the front color can be read on the back color, see
[Color](color-management.md#the-color-panel). When you export for a website, write a description of the picture there; the
file itself carries none.

## If something does not work

| What happens | Why |
| --- | --- |
| Tab never reaches the photo | Use **Skip to canvas**, the first stop on the page |
| A letter changes the tool instead of writing | You are not in a text field. With Ask open, press `/` to go to its box |
| Letters do nothing in the layer list | There they belong to the list. Press Esc, or go to the photo |
| Something still moves with reduced motion on | That is a fault. Please report it |
| A window does not close with Esc | A few wait for an answer on purpose, so that nothing is lost |
