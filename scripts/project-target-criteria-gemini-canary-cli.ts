/** Dedicated CLI entrypoint; importing the canary runner has no execution side effect. */
import { main } from './project-target-criteria-gemini-canary';

void main().then((code) => { process.exitCode = code; });
