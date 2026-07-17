import Stripe from "stripe";
import { assertEquals } from "./test_helpers.ts";

Deno.test("Stripe signatures verify against the untouched raw body in Deno", async () => {
  const secret = "whsec_local_test_only";
  const payload = JSON.stringify({
    id: "evt_local_test",
    object: "event",
    type: "customer.subscription.updated",
    created: 1_700_000_000,
    livemode: false,
    data: { object: {} },
  });
  const cryptoProvider = Stripe.createSubtleCryptoProvider();
  const signature = await Stripe.webhooks.generateTestHeaderStringAsync(
    { payload, secret, cryptoProvider },
  );
  const stripe = new Stripe("sk_test_local_only");
  const event = await stripe.webhooks.constructEventAsync(
    payload,
    signature,
    secret,
    undefined,
    cryptoProvider,
  );

  assertEquals(event.id, "evt_local_test");
});
