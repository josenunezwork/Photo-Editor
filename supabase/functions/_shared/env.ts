export interface EnvSource {
  get(name: string): string | undefined;
}

const denoEnv: EnvSource = {
  get(name: string): string | undefined {
    return Deno.env.get(name);
  },
};

export class ConfigurationError extends Error {
  readonly code = "configuration_error";

  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

export function optionalEnv(
  names: readonly string[],
  source: EnvSource = denoEnv,
): string | undefined {
  for (const name of names) {
    const value = source.get(name)?.trim();
    if (value) return value;
  }
  return undefined;
}

export function requiredEnv(
  names: readonly string[],
  source: EnvSource = denoEnv,
): string {
  const value = optionalEnv(names, source);
  if (value) return value;

  throw new ConfigurationError(
    `Missing required environment variable: ${names.join(" or ")}`,
  );
}

export function booleanEnv(
  name: string,
  fallback: boolean,
  source: EnvSource = denoEnv,
): boolean {
  const raw = source.get(name)?.trim().toLowerCase();
  if (!raw) return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  throw new ConfigurationError(`${name} must be true or false`);
}

export function integerEnv(
  name: string,
  fallback: number,
  options: { min: number; max: number },
  source: EnvSource = denoEnv,
): number {
  const raw = source.get(name)?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new ConfigurationError(`${name} must be an integer`);
  }

  const value = Number(raw);
  if (
    !Number.isSafeInteger(value) || value < options.min || value > options.max
  ) {
    throw new ConfigurationError(
      `${name} must be between ${options.min} and ${options.max}`,
    );
  }
  return value;
}

export function appUrl(source: EnvSource = denoEnv): URL {
  const raw = requiredEnv(["APP_URL"], source);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigurationError("APP_URL must be an absolute URL");
  }
  if (!(["https:", "http:"].includes(url.protocol))) {
    throw new ConfigurationError("APP_URL must use https or http");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ConfigurationError(
      "APP_URL must not include credentials, a query, or a fragment",
    );
  }
  return url;
}
