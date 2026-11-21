# Browser verification

On 2026-11-21 the owner removed the Playwright browser suites and the UI census.
Landings were taking 1½–3 hours, with most of the time spent waiting for browser slots.
To inspect or recover the retired files, use the pre-removal Git tree named in [ADR 0142](../adr/0142-concurrent-landing-gate.md).

For changes people see, use a private local dev server and real mouse and keyboard input at
1440 × 900. Also check 1280 × 720 when changing layout. Use ordinary-size real photos when
judging image changes. Stop the server when done. Vitest's Chromium GPU tests, the production
chunk evaluation, and command-line tools that use the Playwright library remain available.
Install Chromium for those checks with `npx playwright install chromium`.
