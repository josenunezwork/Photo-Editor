/** Dedicated CLI entrypoint; importing the canary runner has no side effects. */
import { main } from './project-analysis-gemini-canary';

void main().then((code) => {
  process.exitCode = code;
});
