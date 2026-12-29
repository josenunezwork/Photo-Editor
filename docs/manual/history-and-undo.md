# Undo and history

`⌘Z` takes back the last thing you did, `⇧⌘Z` brings it back. Large changes take a moment to load back from this device and show **Undoing…** or **Redoing…** while they work; another press waits its turn instead of being dropped. The **History** panel shows every step, so you can go back many
at once, look at an earlier moment, or take out one single step.

While a filter or a fill is still running, `⌘Z` stops it. While a draft from Ask waits on the photo, `⌘Z` puts the draft away,
and `⇧⌘Z` brings it back. The step before stays.

## Go back

Open **History**: in Pro it is in the dock at the right, in Essentials it is one of the four tabs there.

![The History panel after going back to the third of five steps: each has a small picture, and the two later ones are faded](../screenshots/history-panel.webp)

| To | Do this |
| --- | --- |
| See the photo at an earlier step | Rest the pointer on the step. Nothing changes yet |
| Go back to it | Click it. The later steps stay in the list, faded |
| Go forward again | Click a later step, or press ⇧⌘Z |
| See how the photo came about | Press on the list and drag along it |
| Take out one step and keep all later ones | Right-click it and choose **Take Out This Step** |
| Bring back one place and keep the rest | Paint over it with the [History Brush](painting.md#take-something-away) (`⇧S`). To go back to one step and not to the opened photo, click the small brush to the left of that step first |
| Compare with that moment | Right-click it and choose **Show as Before**, then press `Y` |
| Find a step | The magnifier above the list: type a word, or show only one kind of step |

**One thing to know:** if you go back and then change something, the faded steps are gone. To try a second idea and keep the
first one, choose **File ▸ Photo & Brand ▸ Duplicate Document** before you go back.

**Take Out This Step** works for adjustments, filters and layers you added. Paint, crops and fills cannot be taken out from the
middle, because later steps were made on top of them.

## Mark a good moment

Press **Add bookmark** above the list, and give the moment a name, such as "before the background". Click the bookmark to
return to it. Bookmarks last as long as the photo stays open.

## Do the same steps on other photos

1. Press **Record** above the list, make the edit, and press **Stop**. Look through the steps, give them a name and save them.
2. Open the project with the other photos and choose **Project options ▸ Run Automation…**.

**Steps you already did** without recording: press **Save These Steps…** and choose the first and the last one. In a project,
**Project options ▸ Apply Recorded Steps…** repeats them.

Not every step can be repeated: a brush stroke belongs to one photo. The app says which ones cannot.
[Repeat your steps on other photos](automations.md) has the details, also for a folder without opening the app.

## How long it lasts

- Each open photo has its own history. Changing tabs keeps it.
- **Closing the photo or reloading the page ends it.** The project file keeps your layers and adjustments, but not the list of
  steps.
- The list holds up to 2,000 steps, or as much as your computer's memory allows. The oldest steps go first, and the app tells you.
- **⋯ ▸ Clear History…** (or **Edit ▸ Clear History**) frees that memory. The photo stays as it is, but you cannot go back any more.

For a state you want to have next week, save it. A photo in a project keeps its older saved versions, see
[Version history](project-hub.md#version-history).

## What is not a step

Zooming, moving around, showing or hiding panels, comparing and changing between Essentials and Pro do not change the photo, so
they are not in the list and ⌘Z does not touch them.

## If something does not work

| What happens | Why |
| --- | --- |
| ⌘Z does nothing | The cursor is in a text field, which has its own undo. Click the photo first |
| ⌘Z in a project does not undo Keep | It does until you leave the project or reload the page. After that, open **Looks…**, then **Review Results**. Each kept photo has **Undo**, and **More** has **Undo Every Keep**. For a Keep in Ask, press **Undo All** beside “Kept” in the conversation |
| ⌘Z takes back only one point | You are in the middle of a path or a lasso. Finish it with Enter, or drop it with Esc |
| ⌘Z changes only the text | You are still typing on the photo. Finish the text first |
| A step has no small picture | None was made at that moment. Click the step to see it |
| The first steps are missing | The list was full. The oldest ones went first |
