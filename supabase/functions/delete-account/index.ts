import {
  beginAccountDeletion,
  cleanupStripeAccount,
  isMissingAuthUser,
  markAccountDeleted,
  markAuthDeleting,
  markProviderCleaned,
  recordDeletionFailure,
  requiresStripeCleanup,
  stripeCleanupErrorCode,
} from "../_shared/account_deletion.ts";
import { createAdminClient, requireUser } from "../_shared/auth.ts";
import {
  handleJsonEndpoint,
  HttpError,
  readJsonObject,
} from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import {
  assertConfirmationEmail,
  deleteAccountAndFiles,
  type EarlierDeletion,
  finishEarlierDeletions,
  isUnknownUser,
  PROJECT_FILES_BUCKET,
  sweepProjectFiles,
  SWEEPS_AFTER_ANSWER_MS,
} from "./logic.ts";

const wait = (milliseconds: number) =>
  new Promise<void>((done) => setTimeout(done, milliseconds));

/** Work that goes on once the answer is sent. The hosted runtime stays up for it only when told. */
function afterAnswer(work: () => Promise<void>): void {
  const running = work().catch(() => {
    console.error("Work after the account deletion answer did not finish.");
  });
  const { EdgeRuntime: runtime } = globalThis as {
    EdgeRuntime?: { waitUntil(work: Promise<unknown>): void };
  };
  runtime?.waitUntil(running);
}

const EARLIER_DELETIONS_OF_A_KIND = 5;
const RECENT_DAYS = 3;
const FILES_UNFINISHED = "project_files_cleanup_failed";

/** Open deletions, then recent ones, each with the one not looked at for longest first. */
async function earlierDeletions(
  admin: ReturnType<typeof createAdminClient>,
  exceptUserId: string,
): Promise<EarlierDeletion[]> {
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
  const rows = () =>
    admin.from("account_deletion_requests").select("id,user_id")
      .neq("user_id", exceptUserId)
      .order("updated_at", { ascending: true })
      .limit(EARLIER_DELETIONS_OF_A_KIND);
  const answers = [
    await rows().eq("state", "auth_deleting")
      .eq("last_error_code", FILES_UNFINISHED),
    await rows().eq("state", "completed").gte("completed_at", since),
  ];
  return answers.flatMap(({ data }) => data ?? [])
    .map((row) => ({ requestId: String(row.id), userId: String(row.user_id) }));
}

Deno.serve((request) =>
  handleJsonEndpoint(request, async (currentRequest) => {
    const body = await readJsonObject(currentRequest);
    const { user } = await requireUser(currentRequest);
    assertConfirmationEmail(body.confirmationEmail, user.email);

    const admin = createAdminClient();
    const deletion = await beginAccountDeletion(admin, user.id);

    if (deletion.state === "requested") {
      try {
        if (requiresStripeCleanup(deletion)) {
          await cleanupStripeAccount(stripeClient(), deletion);
        }
      } catch (error) {
        await recordDeletionFailure(
          admin,
          deletion.deletionRequestId,
          "billing_provider",
          stripeCleanupErrorCode(error),
        );
        throw new HttpError(
          502,
          "account_provider_cleanup_failed",
          "The billing provider could not be cleaned up. Your account was not deleted; retry safely.",
          { retryable: true, stage: "billing_provider" },
        );
      }
      await markProviderCleaned(admin, deletion.deletionRequestId);
    }

    // Project rows cascade with auth.users via FK, but the user's opt-in backup
    // archives live in Storage and are removed here.
    const storage = admin.storage.from(PROJECT_FILES_BUCKET);
    const filesRemoved = await deleteAccountAndFiles({
      storage,
      userId: user.id,
      wait,
      deleteSignIn: async () => {
        await markAuthDeleting(admin, deletion.deletionRequestId);
        const { error } = await admin.auth.admin.deleteUser(user.id);
        if (!error || isMissingAuthUser(error)) return;
        await recordDeletionFailure(
          admin,
          deletion.deletionRequestId,
          "auth_provider",
          "auth_delete_failed",
        );
        throw new HttpError(
          503,
          "account_deletion_unavailable",
          "Billing cleanup completed, but account deletion is temporarily unavailable. Retry safely.",
          { retryable: true, stage: "auth_provider" },
        );
      },
    });

    let finalized = false;
    const finalize = async (): Promise<void> => {
      try {
        await markAccountDeleted(admin, deletion.deletionRequestId);
        finalized = true;
      } catch {
        await recordDeletionFailure(
          admin,
          deletion.deletionRequestId,
          "finalization",
          "tombstone_finalization_failed",
        );
      }
    };
    if (filesRemoved) await finalize();

    afterAnswer(async () => {
      const removed = await sweepProjectFiles(
        storage,
        user.id,
        SWEEPS_AFTER_ANSWER_MS,
        wait,
      );
      if (removed && !finalized) await finalize();
      if (!removed) {
        await recordDeletionFailure(
          admin,
          deletion.deletionRequestId,
          "finalization",
          FILES_UNFINISHED,
        );
      }
      await finishEarlierDeletions({
        storage,
        deletions: await earlierDeletions(admin, user.id),
        isSignInGone: async (userId) =>
          isUnknownUser((await admin.auth.admin.getUserById(userId)).error),
        complete: (requestId) => markAccountDeleted(admin, requestId),
        recordFailure: (requestId) =>
          recordDeletionFailure(
            admin,
            requestId,
            "finalization",
            FILES_UNFINISHED,
          ),
      });
    });

    if (!finalized) {
      // Auth deletion is authoritative for the caller. The durable
      // auth_deleting tombstone is intentionally recognizable by reconciliation.
      return {
        status: 202,
        body: {
          deleted: true,
          finalizationPending: true,
          deletionRequestId: deletion.deletionRequestId,
        },
      };
    }

    return {
      body: {
        deleted: true,
        deletionRequestId: deletion.deletionRequestId,
      },
    };
  })
);
