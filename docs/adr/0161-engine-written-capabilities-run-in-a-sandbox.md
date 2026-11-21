# ADR 0161 — Engine-Written Capabilities Run in a Sandbox, and Are Not Wired In Yet

Status: Accepted. Decided by the planning session under the owner's delegation on 2026-11-18.
Number 0160 is reserved for the brand-mark change to the on-device look, which lands separately.

[ADR 0172](0172-saved-looks-carry-proven-steps-on-this-device.md) records the later authoring
and saved-look integration. The sandbox requirements below still apply.

## Decision

A saved look will be able to carry a small program written by the image engine for a project's
edge cases (a mask, a measurement or a verdict). The runtime for such programs lands now, called
by nothing. No look runs a capability, no engine writes one, and no screen mentions one until the
conditions under "Before model-written code runs" are met.

The owner's direction: code is the engine's main lever. The engine writes a program once, the
device proves it on samples and held-out photos, and afterwards it runs on the device with no
engine, at no cost per photo, from the screen and from the command line.

## What the runtime is

- **Language.** `capability-js-v1`: named top-level functions over numbers and typed arrays, a
  frozen standard library (`capability-std-v1`), no strings, no objects, no property assignment.
- **Compiler.** A recursive-descent parser builds a syntax tree with a closed set of node kinds
  and bounded depth; the code that runs is emitted from that tree with every identifier renamed,
  every block braced and every sub-expression parenthesised. The engine runs exactly the program
  that was verified. Malformed input gets a compile error, never a host crash.
- **Browser.** A Worker inside a sandboxed `srcdoc` frame with an opaque origin and its own
  content security policy (`default-src 'none'`, `connect-src 'none'`). The library's photos and
  any stored provider key live in the app's origin and are out of reach of that frame.
- **Command line.** A child process under Node's permission model with an empty environment and a
  neutral working directory; inside it, a fresh evaluation context that receives nothing from the
  parent's realm. Messages are length-bounded frames with unpredictable ids; anything stray kills
  the child.
- **Bounds.** A step budget, accounted allocation (64 MiB), and a wall-clock limit enforced from
  outside the program in both environments.

## One change to the app's content security policy

The frame's bridge script is inline in `about:srcdoc`, which inherits the app page's policy, so the
app's `script-src` gains one pinned SHA-256 hash of that constant script. No `unsafe-inline`, no
`unsafe-eval`, and no change to `frame-src`. The bridge does nothing unless it is in an opaque
origin, is not the top window, and is started by its parent, so the hash cannot be used to start
code in the app's own origin. A test recomputes the hash from the constant.

## Evidence

Three independent reviews attacked it. The first confirmed three bypasses (operator glue in a
token-level compiler, user declarations overriding runtime names, outer-realm objects reaching the
Node context); the compiler was replaced and both boundaries rebuilt. The second and third found
no bypass reachable from compiled code. A 40,000-expression differential test found no case where
the engine parsed emitted code differently from the source. Masks are byte-identical between Node
and Chromium on 29 shop photographs.

## Accepted limits

- Run time is visible to the caller.
- The step budget does not bound processor time; the wall-clock limit does (1 s per photo, 4 s for
  the set step).
- The browser Worker has no heap cap beyond accounted allocation.

## Before model-written code runs

1. On Node 24.20 the permission model does not restrict the network, and code that escaped the
   evaluation context could open local unix sockets. The command line must refuse to run
   capabilities unless the network permission is enforced (Node 26 or later), or those handle
   types must be made unreachable; the README states this accurately either way.
   - Done: `Lock down raw socket handles in Node child bootstrap and detect native network permission`
2. Recursion is rejected at compile time (or depth is counted), so a program cannot succeed in one
   engine and overflow the stack in another.
   - Done: `Reject direct and mutual recursion at compile time via static call graph check`
3. The test-only raw-code entry drives the production session instead of a copy of it.
   - Done: `Drive the production Node capability session from the test-only entry`
4. Errors returned to a model are fixed codes, never process output.
   - Done: `Return fixed error codes and plain sentences from capability sandboxes`
5. The browser boundary test runs in the landing checks of the change that wires the runtime in.

## Not decided here

Sending thumbnails of photos the person did not choose when a capability needs a retry, raising
the authoring spending cap, and sharing capabilities between users are the owner's decisions.
