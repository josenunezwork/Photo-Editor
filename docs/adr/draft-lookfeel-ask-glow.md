# ADR draft — `--ask-glow` and the Ask composer surface

- Status: Draft, decided under the owner's delegation (art-director review of the editor, build card E1-1)
- Date: 2026-12-06
- Amends: ADR 0112 (Graphite theme tokens); the Ask focus treatment in `src/index.css` (`.ask-focus-ring`)

## Context

Coral is reserved for Ask, but the composer spent it on a 44 px square send button that was lit while the field was
empty, and on a 2 px inset ring around the bare text field. The composer had three voices for one field (a visible
question, a placeholder example and a "Shift+Enter" hint line), and every Ask control was 44 px tall at a fine
pointer, so the panel read as a touch form.

## Decision

- New token `--ask-glow`: the Ask coral (`#ff7a50`) at 22% alpha, the same value in both appearances. It is used
  only for the composer's focus halo (`0 0 0 1px var(--ask), 0 0 24px var(--ask-glow)`) and, later, Ask's working
  state. Nothing else may use it.
- The composer is one raised surface (`bg-panel-raised`, 12 px radius). The field, the Point and Brush tools, the
  attach button, the clear button and send all sit inside it. Focus lights the surface, not the bare field; the
  field keeps a transparent outline so forced-colours mode still draws a focus indicator.
- The question is the placeholder; the visible label becomes `sr-only` and the field keeps the same `aria-label`.
  The new-line hint moves to the send tooltip and stays as the field's description until the first send.
- Send is a 28 px round button: ghost while there is nothing to send, coral when there is. When another primary
  action is on screen (`primary={false}`) a ready send is neutral, so Ask never shows two coral buttons.
- `ASK_CONTROL_CLASS` and `ASK_PRIMARY_CLASS` are 28 px (`min-h-7`) with the 8 px radius at a fine pointer; the
  44 px floor stays under `[@media(pointer:coarse)]`.
- Point and Brush are ghost toggles whose pressed state is `bg-accent-surface`, not a coral outline.

## Consequences

- The composer's bottom edge is fixed: Point mode's instruction line grows the surface upward, inside it.
- Ask buttons elsewhere in the panel (Keep, follow-ups, engine offers) shrink to 28 px at a fine pointer through the
  shared classes; their layout is restyled by the other wave-one cards.
- Reduced motion and forced colours are unaffected: the halo is a box shadow, which forced colours drops in favour
  of the outline.
