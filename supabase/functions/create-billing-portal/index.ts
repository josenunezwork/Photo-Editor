import { createAdminClient, requireUser } from "../_shared/auth.ts";
import {
  billingRecordForUser,
  billingRedirectUrl,
  callBillingProvider,
  enforceBillingRateLimit,
  portalConfigurationId,
} from "../_shared/billing.ts";
import {
  handleJsonEndpoint,
  HttpError,
  readOptionalJsonObject,
} from "../_shared/http.ts";
import { stripeClient } from "../_shared/stripe.ts";
import { portalSessionParams } from "./logic.ts";

Deno.serve((request) =>
  handleJsonEndpoint(request, async (currentRequest) => {
    await readOptionalJsonObject(currentRequest);
    const { user } = await requireUser(currentRequest);
    const admin = createAdminClient();
    await enforceBillingRateLimit(admin, user.id, "portal");
    const record = await billingRecordForUser(admin, user.id);
    const customerId = record?.provider_customer_id;
    if (!customerId) {
      throw new HttpError(
        409,
        "billing_customer_not_found",
        "No billing account exists yet. Start checkout before opening billing settings.",
      );
    }

    const session = await callBillingProvider(() =>
      stripeClient().billingPortal.sessions.create(
        portalSessionParams(
          customerId,
          billingRedirectUrl("return"),
          portalConfigurationId(),
        ),
      )
    );
    return { body: { url: session.url } };
  })
);
