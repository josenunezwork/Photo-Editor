# 0130 — System appearance and neutral light chrome

Status: Accepted

Decided by the planning session under the owner's delegation.

New installations follow the system appearance. View → Appearance offers System, Light and Dark;
the existing on-device appearance record preserves explicit choices. The existing toggle command
keeps its id and behavior for saved recipes and command search. The three preference choices are
human UI commands; they do not expand the closed automation surface. System changes update chrome and
the compositor surround without document changes or History entries.

Light chrome uses untinted greys: app #e6e6e6, panel #f2f2f2, raised #fafafa, input #ffffff,
hover #e4e4e4 and active #d8d8d8. Primary #1c1c1c, secondary #505050 and muted #5e5e5e
carry prose. The #707070 control boundary clears 3:1 on the control surfaces. Every colour role
has a light override, including control fills, graphs, states and Ask. Coral #ff7a50 remains the
Ask action with dark #2a160e labels; light frames and text use deeper coral #a63811. Floating
light material is opaque so photographs underneath cannot wash out labels.

The light canvas surround is neutral #404040. It separates a photograph from bright chrome
without putting the photograph on white or adding a coloured cast. Dark retains #121212 and
its existing controls, including the ADR 0112 increased-contrast outlines. The transparency
checker and image compositing do not change. Coral stays off the photograph's edge.

This supersedes ADR 0112's deferral of light palette work. The full palette lives in tokens.css
and its design-system mirror. Token tests measure body text at 4.5:1 and control boundaries at
3:1 in both appearances, with primary text required on dark active rows. No dependency, provider,
spending, document format or upload behavior changes.
