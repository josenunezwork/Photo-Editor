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
