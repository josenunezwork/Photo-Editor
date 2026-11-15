# 0130 — Photo Entry Before Unavailable Looks

## Status

Accepted, decided by the planning session under the owner's delegation.
Amends ADR 0115's always-visible engine status when Ask has no photo.

## Decision

With no photo, Ask leads with Open Photo, a quiet sample and blank-canvas alternative, and the editable request box.
Starting points and the engine connection status appear once a photo is open. The photo entry explains draft and Keep
instead of listing every effect. The request example stays still through focus changes, and More Options holds settings
without repeating the introduction. Starting points remain checked against the on-device interpreter. A person can still write their request
first; opening a photo preserves those words and does not send them. A disabled send button explains its reason on
hover and keyboard focus. Once there is a photo, engine discovery and explicit connection retain ADR 0115's behavior.

The existing file import path also accepts drops over window chrome and Ask. Project and layer drop targets keep
their own behavior and consume a drop once. A window-wide hint disappears after drop, cancellation or loss of focus.

## Consequences

A first visit has one useful next action, without an engine installation instruction beside an empty photo slot.
This changes presentation and drop reach, not import authority, document publication, provider consent or spending.
