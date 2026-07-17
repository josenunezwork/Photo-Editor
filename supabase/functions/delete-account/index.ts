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
  deleteUserProjectFiles,
  PROJECT_FILES_BUCKET,
} from "./logic.ts";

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
    // archives live in Storage and must be removed before we finalize deletion.
    // A failure here throws a retryable error and leaves the account intact.
    await deleteUserProjectFiles(
      admin.storage.from(PROJECT_FILES_BUCKET),
      user.id,
    );

    await markAuthDeleting(admin, deletion.deletionRequestId);
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError && !isMissingAuthUser(deleteError)) {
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
    }

    try {
      await markAccountDeleted(admin, deletion.deletionRequestId);
    } catch {
      await recordDeletionFailure(
        admin,
        deletion.deletionRequestId,
        "finalization",
        "tombstone_finalization_failed",
      );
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
