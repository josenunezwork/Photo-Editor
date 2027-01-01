# Draft ADR: Ask from the command line gives freed memory back to the Mac

Built 1 January 2027.

**What was wrong.** macOS leaves large blocks that a process has freed with that process, for its next ones. A change in a layered file of 48
megapixels held 5.8 GB at its peak, and 1.7 GB of that was nobody's.

**What changed.** The allocator takes `MallocLargeCache=0` from the environment before node runs a line. So `desktop/scripts/ask/start.mjs` sets it
and has node replace itself in place (`process.execve`), once. It is no child: process number, parent, pipes, folder and flags stay, and there is
nobody in between who would have to pass on a Stop.

**What must hold.**
- It starts anew only on macOS, and only where the variable is not set at all. That is what ends the circle, so nothing may take it out of the
  environment in the second start.
- Where node cannot be replaced, or has no `execve`, Ask goes on as before, with more memory and without a word.
- Of node's warnings only the one about `execve` goes unsaid.
- Apple has the name in the published source of its allocator, `libmalloc`, for macOS 15.0 and later, but not in the manual. A system that does
  not know it passes it by.

**What it costs.** About 45 ms for each command, and for so much longer a Stop ends it without the word "Stopped.", as it does while node starts.
Nothing has begun by then.

**Who inherits it.** Electron and its page, the helper for object models, and a writer that a command names, such as `claude`. The locked Python
gets a closed list of settings without it. The Mac app does not have the setting.
