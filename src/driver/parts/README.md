# Driver parts

Each `*.part.ts` file here adds keys to the test-only driver (`window.__gimpshopDriver`, contract in
`../driverApi.ts`). `../installDriver.ts` loads every part with `import.meta.glob` inside its own lazily loaded
chunk, so a default production build contains none of them.

A part's default export is a `DriverPart`:

```ts
import type { DriverPart } from '../driverApi';

const part: DriverPart = {
  name: 'idle',
  install: (ctx) => ({
    pending: () => ({ /* ... */ }),
  }),
};
export default part;
```

Rules, enforced by `../installDriver.test.ts` and `../driverBoundary.test.ts`:

- `install` runs once, synchronously, before the object is frozen and published. Return only the keys you own.
- A part may not return a core key (`version`, `build`, `ready`, `errors`) or a key another part already returned;
  install throws and the driver is not published.
- The driver drives the visible UI. A part never applies an edit, runs a command, keeps or undoes; never calls
  `fetch`, XHR, WebSocket, EventSource or `sendBeacon`; never touches localStorage, sessionStorage, IndexedDB or
  `navigator.storage`; never calls the automation command bridge; never imports a spending, paid-call,
  credential, consent or recipient module; never starts a model download, flips a setting or accepts a prompt.
- Image bytes come from the caller. Parts never read files or folders.
- Plain-object members (such as `seed`) are frozen one level deep with the driver. Do not return app state you
  expect to change.
