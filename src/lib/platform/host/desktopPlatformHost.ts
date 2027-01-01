// The desktop host: wraps the preload bridge and validates every request before it leaves and every
// reply before it is used. It never trusts the bridge's shape. Loaded lazily by bootPlatformHost only
// when a bridge of the expected version is present, so browsers never download it.

import {
  isMenuLabel,
  isMenuShortcut,
  parseEvent,
  parseRequest,
  parseResponse,
  type DesktopBridge,
  type DesktopChannel,
  type DesktopEvent,
  type DesktopEventTable,
  type DesktopReply,
  type DesktopRequest,
  type DesktopResponse,
  type DesktopSection,
} from './desktopBridgeContract';
import { webPlatformHost, type PlatformHost } from './platformHost';

/** One validated round trip. A throw or malformed reply never reaches the caller as data. */
export async function callDesktop<C extends DesktopChannel>(
  bridge: DesktopBridge,
  channel: C,
  request: DesktopRequest<C>,
): Promise<DesktopReply<DesktopResponse<C>>> {
  const checked = parseRequest(channel, request);
  if (!checked.ok) return checked;
  let raw: unknown;
  try {
    raw = await bridge.invoke(channel, checked.value);
  } catch {
    return { ok: false, code: 'failed' };
  }
  return parseResponse(channel, raw);
}

function subscribe<E extends DesktopEvent>(
  bridge: DesktopBridge,
  event: E,
  listener: (payload: DesktopEventTable[E]) => void,
): () => void {
  try {
    const off = bridge.on(event, (payload) => {
      const parsed = parseEvent(event, payload);
      if (parsed !== undefined) listener(parsed);
    });
    return () => { try { off(); } catch { /* Unsubscribing from a gone bridge is a no-op. */ } };
  } catch {
    return () => undefined;
  }
}

/** Asks the bridge which sections it offers and builds a host with exactly those; the rest are null. */
export async function createDesktopPlatformHost(bridge: DesktopBridge): Promise<PlatformHost> {
  const capabilities = await callDesktop(bridge, 'capabilities', {});
  if (!capabilities.ok) throw new Error('desktop capabilities unavailable');
  const has = (section: DesktopSection) => capabilities.value.sections.includes(section);
  const call = <C extends DesktopChannel>(channel: C) => (request: DesktopRequest<C>) => callDesktop(bridge, channel, request);

  const host = {
    window: has('window')
      ? Object.freeze({
        focus: () => { void callDesktop(bridge, 'window.focus', {}); },
        systemMenu: Object.freeze({
          show: ({ menu, rows }: DesktopRequest<'window.menu'>) => callDesktop(bridge, 'window.menu', { menu, rows: rows.map((shown) => {
            // A photo may be called "Copy". In quotes it passes for no row of the system's, and does not cost the whole menu.
            const row = shown === null || isMenuLabel(shown.label) ? shown : { ...shown, label: `“${shown.label}”` };
            if (row === null || row.shortcut === undefined || isMenuShortcut(row.id, row.shortcut)) return row;
            const { shortcut: _kept, ...rest } = row;
            return rest;
          }) }),
          editing: call('window.editing'),
          onCommand: (listener: (chosen: DesktopEventTable['window.menuCommand']) => void) => subscribe(bridge, 'window.menuCommand', listener),
        }),
      })
      : webPlatformHost.window,
    background: has('awake')
      ? Object.freeze({ hold: call('awake.hold'), release: call('awake.release'), status: call('awake.status') })
      : null,
    folders: has('folders')
      ? Object.freeze({
        pick: call('folders.pick'),
        grants: call('folders.grants'),
        entries: call('folders.entries'),
        read: call('folders.read'),
        write: call('folders.write'),
        reveal: call('folders.reveal'),
        watch: call('folders.watch'),
        unwatch: call('folders.unwatch'),
        forget: call('folders.forget'),
        onChanged: (listener: (change: DesktopEventTable['folders.changed']) => void) => subscribe(bridge, 'folders.changed', listener),
      })
      : null,
    engine: has('engine')
      ? Object.freeze({
        status: call('engine.status'),
        start: call('engine.start'),
        stop: call('engine.stop'),
        pairing: call('engine.pairing'),
        setup: call('engine.setup'),
        configure: call('engine.configure'),
        startSandbox: call('engine.startSandbox'),
        windowRestart: { current: null },
        onChanged: (listener: (status: DesktopEventTable['engine.changed']) => void) => subscribe(bridge, 'engine.changed', listener),
      })
      : null,
    image: has('image') ? Object.freeze({ decodeHeic: call('image.decodeHeic') }) : null,
    keys: has('keys')
      ? Object.freeze({ describe: call('keys.describe'), test: call('keys.test'), list: call('keys.list'), get: call('keys.get'), set: call('keys.set'), forget: call('keys.forget') })
      : null,
    notify: has('notify')
      ? Object.freeze({
        show: call('notify.show'),
        progress: call('notify.progress'),
        onClicked: (listener: (click: DesktopEventTable['notify.clicked']) => void) => subscribe(bridge, 'notify.clicked', listener),
      })
      : null,
    models: has('models') ? Object.freeze({ status: call('models.status'), segment: call('models.segment') }) : null,
    files: has('files')
      ? Object.freeze({
        dragOut: call('files.dragOut'),
        takeOpened: call('files.takeOpened'),
        reveal: call('files.reveal'),
        arrived: call('files.arrived'),
        reopen: call('files.reopen'),
        keepOpened: call('files.keepOpened'),
        share: call('files.share'),
        onOpened: (listener: (opened: DesktopEventTable['files.opened']) => void) => subscribe(bridge, 'files.opened', listener),
      })
      : null,
    memory: has('memory') ? Object.freeze({ limits: call('memory.limits') }) : null,
    ai: has('ai') ? Object.freeze({ list: call('ai.list'), run: call('ai.run'), cancel: call('ai.cancel'), onWrote: (listener: (piece: DesktopEventTable['ai.wrote']) => void) => subscribe(bridge, 'ai.wrote', listener) }) : null,
    askWay: has('keys') ? Object.freeze({ state: call('askWay.state'), choose: call('askWay.choose'), saveKey: call('askWay.saveKey'), forgetKey: call('askWay.forgetKey'), testKey: call('askWay.testKey'), ask: call('askWay.ask'), cancel: call('askWay.cancel'), onWrote: (listener: (piece: DesktopEventTable['askWay.wrote']) => void) => subscribe(bridge, 'askWay.wrote', listener) }) : null,
    photos: has('photos') ? Object.freeze({ pick: call('photos.pick'), next: call('photos.next') }) : null,
    login: has('login') ? Object.freeze({ get: call('login.get'), set: call('login.set') }) : null,
    accounts: has('accounts')
      ? Object.freeze({
        list: call('accounts.list'),
        refresh: call('accounts.refresh'),
        signIn: call('accounts.signIn'),
        onChanged: (listener: (list: DesktopEventTable['accounts.changed']) => void) => subscribe(bridge, 'accounts.changed', listener),
      })
      : null,
    programBox: has('programBox')
      ? Object.freeze({ status: call('programBox.status'), choose: call('programBox.choose'), known: call('programBox.known'), start: call('programBox.start'), step: call('programBox.step'), end: call('programBox.end') })
      : null,
    desk: has('desk')
      ? Object.freeze({ status: call('desk.status'), start: call('desk.start'), goOn: call('desk.goOn'), stop: call('desk.stop'), letGo: call('desk.letGo'), answer: call('desk.answer'), rows: call('desk.rows'), give: call('desk.give'), take: call('desk.take') })
      : null,
  } satisfies PlatformHost;
  return Object.freeze(host);
}
