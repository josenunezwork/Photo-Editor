/** As long as the server takes a project's name: `projects_name_length` in the project sync migration. */
export const MAX_PROJECT_NAME_CHARS = 200;

/** The line under a name field once the name is as long as it can be. */
export function projectNameLimitNote(name: string): string | undefined {
  return name.length < MAX_PROJECT_NAME_CHARS ? undefined
    : `A name can have up to ${MAX_PROJECT_NAME_CHARS.toString()} characters. This has ${name.length.toString()}.`;
}

/** A name the app makes itself, such as a folder's or a copy's: cut where it must be, so that it still gets its ending. */
export function fittingProjectName(base: string, ending = ''): string {
  if (base.length + ending.length <= MAX_PROJECT_NAME_CHARS) return base + ending;
  // The cut can fall between the two halves of one character, and half a character is no text.
  return base.slice(0, MAX_PROJECT_NAME_CHARS - ending.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + ending;
}

export function availableProjectName(base: string, taken: ReadonlySet<string>): string {
  const plain = fittingProjectName(base);
  if (!taken.has(plain)) return plain;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = fittingProjectName(base, ` (${suffix.toString()})`);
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
