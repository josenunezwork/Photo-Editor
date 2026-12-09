/**
 * Runs `work` once the browser has had a chance to paint what was just committed. The frame callback runs before
 * that paint, so the work is posted from it as a task. A hidden tab holds frames back; the timer keeps the work from
 * waiting on the tab coming forward.
 */
export function afterNextPaint(work: () => void): void {
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    work();
  };
  requestAnimationFrame(() => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); run(); };
    channel.port2.postMessage(null);
  });
  setTimeout(run, 250);
}
