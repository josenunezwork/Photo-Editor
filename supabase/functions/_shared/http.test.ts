import {
  handleJsonEndpoint,
  HttpError,
  readJsonObject,
  readOptionalJsonObject,
  requireString,
} from "./http.ts";
import { assertEquals, assertRejects } from "./test_helpers.ts";

Deno.test("JSON request parsing enforces objects and size limits", async () => {
  const parsed = await readJsonObject(
    new Request("https://functions.example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "claim" }),
    }),
  );
  assertEquals(parsed.action, "claim");

  await assertRejects(
    () =>
      readJsonObject(
        new Request("https://functions.example.com", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "[]",
        }),
      ),
    "JSON object",
  );
  await assertRejects(
    () =>
      readJsonObject(
        new Request("https://functions.example.com", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tooLarge: "x".repeat(32) }),
        }),
        8,
      ),
    "too large",
  );
});

Deno.test("bodyless POST endpoints accept an omitted JSON body", async () => {
  const parsed = await readOptionalJsonObject(
    new Request("https://functions.example.com", { method: "POST" }),
  );
  assertEquals(parsed, {});
});

Deno.test("string validation provides a public HTTP error", () => {
  let captured: unknown;
  try {
    requireString({ leaseId: "not-a-uuid" }, "leaseId", {
      maxLength: 36,
      pattern: /^[0-9a-f-]{36}$/,
    });
  } catch (error) {
    captured = error;
  }
  assertEquals(captured instanceof HttpError, true);
  assertEquals((captured as HttpError).status, 400);
});

Deno.test("configuration-error responses echo the request Origin for CORS", async () => {
  const previousOrigins = Deno.env.get("ALLOWED_ORIGINS");
  const previousAppUrl = Deno.env.get("APP_URL");
  // Force configuredOrigins() to throw by leaving APP_URL unset.
  Deno.env.delete("ALLOWED_ORIGINS");
  Deno.env.delete("APP_URL");
  try {
    const withOrigin = await handleJsonEndpoint(
      new Request("https://functions.example.com", {
        method: "POST",
        headers: {
          Origin: "https://editor.example.com",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      () => Promise.resolve({ body: {} }),
    );
    assertEquals(withOrigin.status, 503);
    assertEquals(
      withOrigin.headers.get("Access-Control-Allow-Origin"),
      "https://editor.example.com",
    );
    assertEquals(withOrigin.headers.get("Vary"), "Origin");

    const withoutOrigin = await handleJsonEndpoint(
      new Request("https://functions.example.com", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
      () => Promise.resolve({ body: {} }),
    );
    assertEquals(withoutOrigin.status, 503);
    assertEquals(
      withoutOrigin.headers.get("Access-Control-Allow-Origin"),
      null,
    );
    assertEquals(withoutOrigin.headers.get("Vary"), "Origin");
  } finally {
    if (previousOrigins === undefined) Deno.env.delete("ALLOWED_ORIGINS");
    else Deno.env.set("ALLOWED_ORIGINS", previousOrigins);
    if (previousAppUrl === undefined) Deno.env.delete("APP_URL");
    else Deno.env.set("APP_URL", previousAppUrl);
  }
});

Deno.test("rate-limit responses include a stable Retry-After header", async () => {
  const previousOrigins = Deno.env.get("ALLOWED_ORIGINS");
  const previousAppUrl = Deno.env.get("APP_URL");
  Deno.env.set("ALLOWED_ORIGINS", "https://editor.example.com");
  Deno.env.set("APP_URL", "https://editor.example.com");
  try {
    const response = await handleJsonEndpoint(
      new Request("https://functions.example.com", {
        method: "POST",
        headers: {
          Origin: "https://editor.example.com",
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      () =>
        Promise.reject(
          new HttpError(
            429,
            "rate_limit_exceeded",
            "Wait.",
            { retryAfterSeconds: 60 },
          ),
        ),
    );
    assertEquals(response.status, 429);
    assertEquals(response.headers.get("Retry-After"), "60");
  } finally {
    if (previousOrigins === undefined) Deno.env.delete("ALLOWED_ORIGINS");
    else Deno.env.set("ALLOWED_ORIGINS", previousOrigins);
    if (previousAppUrl === undefined) Deno.env.delete("APP_URL");
    else Deno.env.set("APP_URL", previousAppUrl);
  }
});
