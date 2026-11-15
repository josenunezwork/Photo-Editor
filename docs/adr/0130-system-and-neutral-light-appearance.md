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
checker and image compositing do not change. Preview status messages use a separate on-canvas
text role, because dark text from the surrounding light chrome cannot be read on this surround. Coral stays off the photograph's edge.

This supersedes ADR 0112's deferral of light palette work. The full palette lives in tokens.css
and its design-system mirror. Token tests measure body text at 4.5:1 and control boundaries at
3:1 in both appearances, with primary text required on dark active rows. No dependency, provider,
spending, document format or upload behavior changes.


Measured WCAG contrast (primary / secondary / muted text, then control boundary):

| Surface | Dark text | Dark outline | Light text | Light outline |
| --- | --- | ---: | --- | ---: |
| App | 15.63 / 7.70 / 7.61 | 5.78 | 13.66 / 6.46 / 5.20 | 3.97 |
| Panel | 12.80 / 6.30 / 6.23 | 4.73 | 15.22 / 7.20 / 5.79 | 4.42 |
| Raised | 10.42 / 5.13 / 5.07 | 3.85 | 16.33 / 7.73 / 6.21 | 4.74 |
| Input | 16.75 / 8.25 / 8.15 | 6.19 | 17.04 / 8.06 / 6.48 | 4.95 |
| Hover | 10.42 / 5.13 / 5.07 | 3.85 | 13.40 / 6.34 / 5.10 | 3.90 |
| Active | 8.38 / primary only / primary only | 3.10 | 11.96 / 5.66 / 4.55 | 3.47 |

Dark outlines are the increased-contrast option from ADR 0112; ordinary dark controls retain
fill separation. Light controls retain ordinary outlines. Ask action labels measure 6.68:1
and hover labels 8.09:1 in both appearances. Ask primary prose on its tint measures 11.14:1 dark
and 14.16:1 light; the light signature measures 5.27:1 on app, 5.87:1 on panel, 6.30:1 on raised
and 5.46:1 on its tint. On-canvas status ink measures 8.38:1 dark and 9.51:1 light.
