let stopped = false;
export function stop(): void { stopped = true; }
export function running(): void { if (stopped) throw new Error('location-operation-interrupted'); }
