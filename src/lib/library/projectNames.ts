export function availableProjectName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base} (${suffix.toString()})`;
    if (!taken.has(candidate)) return candidate;
  }
}

export interface ProjectNameReservation {
  readonly name: string;
  readonly resolve: (existingNames: readonly string[]) => string;
  readonly release: () => void;
}

// Drops hold provisional names while reading. Only their own writes resolve these
// reservations against the saved names, since other writers may use a held name.
const reservations = new Map<string, ProjectNameReservation>();

export function reserveProjectName(base: string, existingNames: readonly string[]): ProjectNameReservation {
  const name = availableProjectName(base, new Set([...existingNames, ...reservations.keys()]));
  const reservation: ProjectNameReservation = {
    name,
    resolve: (savedNames) => {
      const taken = new Set(savedNames);
      for (const [heldName, owner] of reservations) {
        if (owner !== reservation) taken.add(heldName);
      }
      return taken.has(name) ? availableProjectName(base, taken) : name;
    },
    release: () => {
      if (reservations.get(name) === reservation) reservations.delete(name);
    },
  };
  reservations.set(name, reservation);
  return reservation;
}
