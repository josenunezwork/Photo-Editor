import { HttpError } from "../_shared/http.ts";

export function normalizedEmail(value: string): string {
  return value.trim().toLocaleLowerCase("en-US");
}

// Guards the irreversible deletion behind an exact, case-insensitive match of
// the signed-in email. Rejects a non-string confirmation, an account with no
// email, and any mismatch with the same 400 the client already handles.
export function assertConfirmationEmail(
  confirmationEmail: unknown,
  userEmail: string | null | undefined,
): void {
  if (
    typeof confirmationEmail !== "string" ||
    !userEmail ||
    normalizedEmail(confirmationEmail) !== normalizedEmail(userEmail)
  ) {
    throw new HttpError(
      400,
      "account_deletion_confirmation_mismatch",
      "Type the signed-in email address exactly to confirm account deletion.",
    );
  }
}

// ---------------------------------------------------------------------------
// Cloud backup cleanup. Project rows cascade with auth.users via FK, but the
// user's Storage objects (opt-in .gimpshop archives under
// project-files/<userId>/…) live outside Postgres and must be removed
// explicitly before the account is finalized.
// ---------------------------------------------------------------------------

export const PROJECT_FILES_BUCKET = "project-files";
const STORAGE_LIST_PAGE_SIZE = 100;
const STORAGE_REMOVE_BATCH_SIZE = 100;
const USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StorageErrorLike {
  readonly message: string;
}

interface StorageEntry {
  readonly name: string;
  // Supabase returns a null id for synthetic "folder" prefixes and a real id
  // for stored objects; we recurse into the former and delete the latter.
  readonly id: string | null;
}

// Structural subset of the Supabase Storage bucket API so unit tests need no SDK.
export interface ProjectFilesStorage {
  list(
    path: string,
    options: { readonly limit: number; readonly offset: number },
  ): Promise<{ data: StorageEntry[] | null; error: StorageErrorLike | null }>;
  remove(
    paths: string[],
  ): Promise<{ data: unknown; error: StorageErrorLike | null }>;
}

function projectFilesCleanupFailed(): HttpError {
  return new HttpError(
    502,
    "account_project_files_cleanup_failed",
    "Your project backup files could not be removed. Your account was not deleted; retry safely.",
    { retryable: true, stage: "project_files" },
  );
}

// Walks project-files/<userId>/ depth-first, paging each prefix, and returns
// every stored object path. Propagates any list failure so the caller aborts
// deletion instead of leaving orphaned pixels behind.
export async function collectUserProjectFilePaths(
  storage: ProjectFilesStorage,
  userId: string,
): Promise<string[]> {
  if (!USER_ID_PATTERN.test(userId)) {
    // Refuse to enumerate an empty/partial prefix that could match other users.
    throw projectFilesCleanupFailed();
  }

  const files: string[] = [];
  const prefixes: string[] = [userId];

  while (prefixes.length > 0) {
    const prefix = prefixes.pop() as string;
    let offset = 0;
    for (;;) {
      const { data, error } = await storage.list(prefix, {
        limit: STORAGE_LIST_PAGE_SIZE,
        offset,
      });
      if (error) throw projectFilesCleanupFailed();

      const entries = data ?? [];
      for (const entry of entries) {
        const path = `${prefix}/${entry.name}`;
        if (entry.id === null) {
          prefixes.push(path);
        } else {
          files.push(path);
        }
      }

      if (entries.length < STORAGE_LIST_PAGE_SIZE) break;
      offset += STORAGE_LIST_PAGE_SIZE;
    }
  }

  return files;
}

// Best-effort removal with error propagation: every batch is attempted so a
// single transient failure does not strand the rest, but the first error is
// re-thrown afterward so the caller keeps the account and can retry safely.
export async function deleteUserProjectFiles(
  storage: ProjectFilesStorage,
  userId: string,
): Promise<number> {
  const paths = await collectUserProjectFilePaths(storage, userId);

  let firstError: StorageErrorLike | null = null;
  for (
    let index = 0;
    index < paths.length;
    index += STORAGE_REMOVE_BATCH_SIZE
  ) {
    const batch = paths.slice(index, index + STORAGE_REMOVE_BATCH_SIZE);
    const { error } = await storage.remove(batch);
    if (error && !firstError) firstError = error;
  }

  if (firstError) throw projectFilesCleanupFailed();
  return paths.length;
}

// ---------------------------------------------------------------------------
// The account and its files.
// ---------------------------------------------------------------------------

export type Wait = (milliseconds: number) => Promise<void>;

/** Pauses between passes: while the person waits, and after the answer. */
export const SWEEPS_BEFORE_ANSWER_MS: readonly number[] = [0, 1_000, 2_000];
export const SWEEPS_AFTER_ANSWER_MS: readonly number[] = [
  10_000,
  20_000,
  30_000,
  40_000,
];

/** Removes the account's files, one pass per pause. True when the last pass succeeded. */
export async function sweepProjectFiles(
  storage: ProjectFilesStorage,
  userId: string,
  pauses: readonly number[],
  wait: Wait,
): Promise<boolean> {
  let succeeded = false;
  for (const pause of pauses) {
    if (pause > 0) await wait(pause);
    try {
      await deleteUserProjectFiles(storage, userId);
      succeeded = true;
    } catch {
      succeeded = false;
    }
  }
  return succeeded;
}

/**
 * Removes the account's files and its sign-in. Throws while the sign-in still exists, so the caller can retry; after
 * that the answer says whether the files are gone.
 */
export async function deleteAccountAndFiles(
  { storage, userId, deleteSignIn, wait }: {
    readonly storage: ProjectFilesStorage;
    readonly userId: string;
    readonly deleteSignIn: () => Promise<void>;
    readonly wait: Wait;
  },
): Promise<boolean> {
  await deleteUserProjectFiles(storage, userId);
  await deleteSignIn();
  return await sweepProjectFiles(
    storage,
    userId,
    SWEEPS_BEFORE_ANSWER_MS,
    wait,
  );
}

// ---------------------------------------------------------------------------
// Earlier deletions.
// ---------------------------------------------------------------------------

/** A row of the service-only deletion table. */
export interface EarlierDeletion {
  readonly requestId: string;
  readonly userId: string;
}

const ACCOUNT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** True only when Auth itself names the user as unknown. Any other error, a plain 404 included, says nothing. */
export function isUnknownUser(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    error.code === "user_not_found";
}

/**
 * Finishes earlier account deletions. Files are touched only under a whole account id from the deletion table, and only
 * when `isSignInGone` says so. One whose files cannot be removed is recorded and stops none of the others.
 */
export async function finishEarlierDeletions(
  { storage, deletions, isSignInGone, complete, recordFailure }: {
    readonly storage: ProjectFilesStorage;
    readonly deletions: readonly EarlierDeletion[];
    readonly isSignInGone: (userId: string) => Promise<boolean>;
    readonly complete: (requestId: string) => Promise<void>;
    readonly recordFailure: (requestId: string) => Promise<void>;
  },
): Promise<void> {
  for (const { requestId, userId } of deletions) {
    const isGone = ACCOUNT_ID.test(userId) &&
      await isSignInGone(userId).catch(() => false);
    if (!isGone) continue;
    try {
      await deleteUserProjectFiles(storage, userId);
      await complete(requestId);
    } catch {
      await recordFailure(requestId).catch(() => undefined);
    }
  }
}
