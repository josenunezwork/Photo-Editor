// @ts-check
// vite-node starts a helper of its own before it reads askCli.ts, and that inherits the environment: so everything secret is out before.
const KEY_PLACE = 'ANTHROPIC_API_KEY';
Reflect.set(globalThis, Symbol.for('gimpshop.ask.key'), process.env[KEY_PLACE] ?? '');
for (const name of Object.keys(process.env)) if (/KEY|TOKEN|SECRET/u.test(name)) Reflect.deleteProperty(process.env, name);
// Until askCli.ts can hear a Stop, nothing has begun that would have to be ended. Without this the Mac would end it without a word.
for (const how of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(how, () => { console.error('Stopped.'); if (process.argv.includes('--json')) console.log('{"is":"sum","failed":"Stopped."}'); process.exit(1); });
// Somebody who ends npm hard means this, and npm can pass nothing on.
const npm = process.ppid;
if (process.env.npm_lifecycle_event?.startsWith('ask')) setInterval(() => { if (process.ppid !== npm) process.emit('SIGHUP'); }, 500).unref();
process.argv.splice(2, 0, 'desktop/scripts/ask/askCli.ts', '--');
await import('../../../node_modules/vite-node/vite-node.mjs');
