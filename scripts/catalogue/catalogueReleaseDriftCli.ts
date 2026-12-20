import { message } from './storage';
import { runReleaseDriftCommand } from './catalogueReleaseDrift';

runReleaseDriftCommand(process.argv.slice(2)).then(
  code => { process.exitCode = code; },
  error => {
    console.error(message(error));
    process.exitCode = 1;
  },
);
