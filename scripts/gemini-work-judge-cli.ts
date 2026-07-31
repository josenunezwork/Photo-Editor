import { main } from './gemini-work-judge';

void main().then((code) => {
  process.exitCode = code;
});
