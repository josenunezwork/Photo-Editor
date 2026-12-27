/**
 * One turn of the window between two strips of a copy. A message, not a timer: a timer waits 4 ms each time, and a
 * second in a hidden tab. A file of its own: the scheduler it could stand in is also loaded by the photo-opening worker.
 */
export function taskTurn(): Promise<void> {
  return new Promise(resolve => {
    if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return; }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}
