import { portalSessionParams } from "./logic.ts";
import { assertEquals } from "../_shared/test_helpers.ts";

Deno.test("portalSessionParams attaches the configuration id when configured", () => {
  assertEquals(
    portalSessionParams("cus_test", "https://editor.test/return", "bpc_test"),
    {
      customer: "cus_test",
      return_url: "https://editor.test/return",
      configuration: "bpc_test",
    },
  );
});

Deno.test("portalSessionParams omits the configuration key entirely when unset", () => {
  const params = portalSessionParams(
    "cus_test",
    "https://editor.test/return",
    undefined,
  );
  assertEquals(params, {
    customer: "cus_test",
    return_url: "https://editor.test/return",
  });
  assertEquals(Object.hasOwn(params, "configuration"), false);
});
