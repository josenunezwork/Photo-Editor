// Ticks for the page's lease heartbeat. A worker's timers are not slowed with a hidden page's, so the run's
// lease is renewed on time while the window is hidden.
const intervals = new Map<number, ReturnType<typeof setInterval>>();

self.onmessage = (event: MessageEvent<{ type: 'start'; id: number; ms: number } | { type: 'stop'; id: number }>) => {
  const message = event.data;
  const running = intervals.get(message.id);
  if (running !== undefined) clearInterval(running);
  intervals.delete(message.id);
  if (message.type === 'start') intervals.set(message.id, setInterval(() => self.postMessage({ id: message.id }), message.ms));
};
