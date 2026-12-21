import { expect, it } from 'vitest';
import { getHubFileMenuCommands, publishHubFileMenuCommands, subscribeHubFileMenuCommands } from './hubFileMenuCommands';

it('withdraws the hub handlers only while they are still the published ones', () => {
  let heard = 0;
  const stop = subscribeHubFileMenuCommands(() => { heard += 1; });
  const first = { newProject: () => {}, importFolder: null };
  const second = { newProject: () => {}, importFolder: () => {} };
  const withdrawFirst = publishHubFileMenuCommands(first);
  const withdrawSecond = publishHubFileMenuCommands(second);
  withdrawFirst();
  expect(getHubFileMenuCommands()).toBe(second);
  withdrawSecond();
  expect(getHubFileMenuCommands()).toBeNull();
  stop();
  expect(heard).toBe(3);
});
