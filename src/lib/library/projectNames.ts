export function availableProjectName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base} (${suffix.toString()})`;
    if (!taken.has(candidate)) return candidate;
  }
}

export interface ProjectNameReservation {
  readonly name: string;
  readonly release: () => void;
}

// The Library checks these reservations at write time because it can create projects
// while a drop is still reading and has no project row of its own.
const reservations = new Map<string, ProjectNameReservation>();

export function isProjectNameReserved(name: string): boolean {
  return reservations.has(name);
}

export function reserveProjectName(base: string, existingNames: readonly string[]): ProjectNameReservation {
  const name = availableProjectName(base, new Set([...existingNames, ...reservations.keys()]));
  const reservation: ProjectNameReservation = {
    name,
    release: () => {
      if (reservations.get(name) === reservation) reservations.delete(name);
    },
  };
  reservations.set(name, reservation);
  return reservation;
}

/** Resolves a reserved name against the durable rows in the same transaction as the write. */
export function resolveReservedProjectName(
  name: string,
  projects: readonly { readonly name: string }[],
  owner?: ProjectNameReservation,
): string {
  const held = reservations.get(name);
  if (!held) return name;
  const taken = new Set(projects.map((project) => project.name));
  for (const [reserved, reservation] of reservations) {
    if (reservation !== owner) taken.add(reserved);
  }
  return availableProjectName(name, taken);
}
