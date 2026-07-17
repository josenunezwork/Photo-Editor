import {
  appUrl,
  booleanEnv,
  type EnvSource,
  integerEnv,
  requiredEnv,
} from "./env.ts";
import { assertEquals, assertRejects } from "./test_helpers.ts";

function source(values: Readonly<Record<string, string>>): EnvSource {
  return { get: (name) => values[name] };
}

Deno.test("environment helpers support aliases and strict values", () => {
  const env = source({
    FALLBACK: " value ",
    ENABLED: "yes",
    LIMIT: "10",
    APP_URL: "https://editor.example.com/app/",
  });
  assertEquals(requiredEnv(["MISSING", "FALLBACK"], env), "value");
  assertEquals(booleanEnv("ENABLED", false, env), true);
  assertEquals(integerEnv("LIMIT", 1, { min: 1, max: 20 }, env), 10);
  assertEquals(appUrl(env).origin, "https://editor.example.com");
});

Deno.test("environment helpers reject unsafe deployment values", async () => {
  await assertRejects(
    () => appUrl(source({ APP_URL: "javascript:alert(1)" })),
    "https or http",
  );
  await assertRejects(
    () => booleanEnv("FLAG", false, source({ FLAG: "maybe" })),
    "true or false",
  );
});
