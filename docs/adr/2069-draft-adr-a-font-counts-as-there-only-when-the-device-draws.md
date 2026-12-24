# ADR 2069 — Draft ADR — A font counts as there only when the device draws it

Date: 2026-12-23

Status: Draft

Decided by: lane font-present, under the owner's delegation of product decisions.

## Context

`document.fonts.check` answers true for a font that does not exist, unless the page declared it with `@font-face`. Three places
trust it: the "font missing" hold of recorded text, the checked edit of a layer's existing words written for Ask, and Creative
Studio. With a missing font each would draw the words in a substitute and call it right.

None of the three can meet a missing font today. Nothing in the app calls the checked edit
(`executeAgentTextContentUpdateV1`); recorded text and Creative Studio cannot name a font and always use the default list.

## Decision

- `src/lib/text/fontPresence.ts` is the one answer. A family is there when text set in it differs in width or line box from the
  fallback behind it, for `serif` or for `monospace`. The browser's check still runs first: it knows page fonts still loading.
- A list is there when one of its named families is, or when it names a platform font such as `system-ui`.
- A closing `serif`, `sans-serif` or `monospace` does not make a named font present. The font picker and the Photoshop import
  add one to every name, so counting it would mean nothing is ever missing. A list of generics alone is always there.
- The default `Inter, system-ui, sans-serif` stays ready without Inter. Most devices lack Inter and have always drawn the default
  in the system font; holding it would stop every recorded text step.
- A found family is remembered until the page's own fonts change. A missing one is looked for again each time, so installing the
  font is enough.

## Consequences

- Nothing a person sees changes today, in Ask, recorded text or Creative Studio. The three guards are ready for later callers.
- When Ask first calls the checked edit, a layer whose font is missing will be refused and its pixels left alone.
- The recorded hold will start to work for the first step kind that carries a font.
