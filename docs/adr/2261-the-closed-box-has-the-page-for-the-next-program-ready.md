# ADR 2261 — The closed box has the page for the next program ready

- Status: draft
- Amends: ADR 2215

## Context

Each program that Ask wrote gets a process of its own that ends with it. Opening one takes 0.2 to 0.5 seconds, more than a
second on a busy Mac, and most requests run several programs, one after the other, with some seconds of the model's
thinking between them.

## Decision

- When a program has ended, the app opens the page for the next one and puts the tools into it. The next program starts there
  in about 50 ms.
- A page is still for one program only. Until it gets its program, nothing but our own code is in it: no file, no photo.
- One page waits at most. It is closed after two minutes, when Ask is turned off, when the app page goes, and when the app quits.
- One that is not ready yet when a program comes is closed, and the program gets a page the old way.
- Memory is counted from outside from the moment something is sent into the page. Before that there is nothing to count.

## Consequences

- For up to two minutes after a program an empty page holds some memory.
- The first program of a request still waits for its page.
