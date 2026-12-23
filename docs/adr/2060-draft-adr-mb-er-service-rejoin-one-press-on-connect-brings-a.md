# ADR 2060 — Draft ADR mb-er-service-rejoin: one press on Connect brings a tab back to the engine

Status: draft (lane service.rejoin, 2026-12-23), decided by the engine round's manager under the owner's delegation.
Amends ADR 0097; ADR 0115's Connect button works again for a second tab.

## Context

The engine makes a new one-run link each time it starts, and pairs only with a page that holds that link. The editor
read the link only while a page was loading, so:

- a tab that lost its engine stayed lost. The new link opened in that tab changes only the fragment, nothing reloads,
  and it was ignored and left in the address bar;
- the link opened in a new tab connected an empty page, and the tab with the photo still could not join it;
- a second tab had no way in but the link in Terminal, although the first tab was connected.

## Decision

1. **A link opened in a running tab is taken in place.** It leaves the address bar at once, as at boot, and becomes the
   tab's offer. Ask opens if the editor is showing and Ask is closed; Home and a project page stay where they are. The
   tab's own link opened again changes nothing. While the tab is connected, a new link is tried first: one that does not
   work does not end the connection, nor the choices and work on it.
2. **A connected tab can hand its link to another tab of the same browser, on that tab's press.** A tab without a link
   asks on a `BroadcastChannel` whether any tab is connected. If one is, the engine door offers **Connect Image Engine**,
   or **Reconnect** after a lost connection. Only that press asks for the link itself. Before it answers, the connected
   tab checks that its engine still accepts the link. The link travels on a channel named by the question's random id,
   so a tab that did not ask is not sent it, and never on the shared channel.
3. **A handed link is stored nowhere.** It stays in that page's memory, and so does a setup that holds it. Reloading
   the page asks for one more press. A link the person opened themselves keeps ADR 0097's tab storage, so a reload still
   keeps that connection. As before, nothing goes to `localStorage`, IndexedDB, a project or a server.
4. **Disconnect wins over a link that is still coming.** The tab it was pressed in lets go of its link and drops one it
   is still checking or that another tab is sending. Until the person opens a link there, or reloads it, it asks no other
   tab for one. Every other tab where the engine connection is running hears it and stops handing on the link it holds at
   that moment, until the person opens a link in that tab too. Those tabs keep their own connections: a set, a method's
   cut-outs or a send read the pairing while they run, and a press in one tab must not cut off work in another. They end
   with their own Disconnect, as before.
5. **Every new pairing clears the sharing choices**, in place or through another tab, so the next request stops at the
   Send card. The documents, drafts and words in the tab are untouched.

## What may not happen

- No tab pairs by itself. Finding out that another tab is connected carries no secret and changes only which button the
  door shows. Pairing without a press stays the owner's decision.
- Joining sends nothing, shares nothing and spends nothing, and the engine's own checks, limits and approvals are
  unchanged. It accepts the same link it accepted before, from the same page address.
- A link is not handed to another browser, profile, private window or page address: the channel does not reach them.

## Consequences

- Script running on the editor's own page address can now ask a connected tab for the link, where before it had to run
  in that tab. ADR 0097 and ADR 0115 already place such script outside the boundary: it is the app itself. The link
  still reaches only the engine on this computer and dies with it.
- A tab that no other tab answers waits a quarter of a second longer before it says where the link is.
- A tab the browser has frozen does not answer, so the door shows the Terminal link as before.
- Disconnect is remembered only in memory, by the tab it was pressed in and by the tabs that heard it. A tab hears it only
  once the engine connection has loaded there. That comes with Ask, or with a project screen that uses the engine, and not
  with the page itself. So one tab is enough to bring a disconnected link back into reach: a tab that still has it in tab
  storage, and that had not loaded the connection yet or is reloaded afterwards. Once that tab is connected, a new tab is
  offered Connect on that link, and so is the tab Disconnect was pressed in once it is reloaded. It always takes the
  person's press. Disconnect in the tab that holds the link, or stopping the engine, ends it.
