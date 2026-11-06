import { main } from './main';
import { stop } from './stop';

process.on('SIGINT', stop); process.on('SIGTERM', stop);
main(process.argv.slice(2)).then(result => {
  console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}).catch(error => {
  console.error('Campaign locations refused:', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
