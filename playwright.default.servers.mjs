// Keep both browser suites on BR1's bounded process/cache lifecycle. The plain
// and hosted ports it binds come from playwright.ports.mjs via that module, so
// this entry point moves with E2E_PORT_BASE without naming a port itself.
export { startDefaultServers as default } from './playwright.agent.servers.mjs';
