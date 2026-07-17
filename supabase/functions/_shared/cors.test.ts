import { configuredOrigins, corsHeaders, isOriginAllowed } from "./cors.ts";
import type { EnvSource } from "./env.ts";
import { assertEquals } from "./test_helpers.ts";

const env: EnvSource = {
  get(name) {
    return {
      APP_URL: "https://editor.example.com",
      ALLOWED_ORIGINS:
        "https://preview.example.com, https://staging.example.com/",
    }[name];
  },
};

Deno.test("CORS reflects configured origins but not unknown origins", () => {
  const origins = configuredOrigins(env);
  const allowed = new Request("https://functions.example.com", {
    headers: { Origin: "https://preview.example.com" },
  });
  const denied = new Request("https://functions.example.com", {
    headers: { Origin: "https://attacker.example" },
  });

  assertEquals(isOriginAllowed(allowed, origins), true);
  assertEquals(
    corsHeaders(allowed, origins).get("access-control-allow-origin"),
    "https://preview.example.com",
  );
  const allowedHeaders = corsHeaders(allowed, origins).get(
    "access-control-allow-headers",
  );
  assertEquals(allowedHeaders?.includes("x-retry-count"), true);
  assertEquals(allowedHeaders?.includes("idempotency-key"), false);
  assertEquals(isOriginAllowed(denied, origins), false);
  assertEquals(
    corsHeaders(denied, origins).get("access-control-allow-origin"),
    null,
  );
});

Deno.test("requests without an Origin header remain valid for server callers", () => {
  const request = new Request("https://functions.example.com");
  assertEquals(isOriginAllowed(request, configuredOrigins(env)), true);
});
