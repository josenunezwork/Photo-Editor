export interface HostedAccessConfig {
  enabled: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  turnstileSiteKey: string;
  billingPriceLabel: string;
  supportEmail: string | null;
  privacyUrl: string;
  termsUrl: string;
}

export interface HostedAccessConfigResult {
  config: HostedAccessConfig;
  errors: string[];
}

export type HostedEnvironment = Record<string, boolean | string | undefined>;

const DEFAULT_BILLING_PRICE_LABEL = '$9 / month';

function trimmedString(value: boolean | string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function hostedModeEnabled(value: boolean | string | undefined): boolean {
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

function validSupabaseUrl(value: string): boolean {
  if (!value) return false;

  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && url.hostname.endsWith('.supabase.co')
      && !url.username
      && !url.password
      && (url.pathname === '/' || url.pathname === '')
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
}

function validPublicHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function jwtRole(value: string): string | null {
  const payload = value.split('.')[1];
  if (!payload) return null;
  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = globalThis.atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
    const parsed = JSON.parse(decoded) as unknown;
    return typeof parsed === 'object' && parsed !== null && 'role' in parsed
      && typeof parsed.role === 'string' ? parsed.role : null;
  } catch {
    return null;
  }
}

function secretSupabaseKey(value: string): boolean {
  const normalized = value.toLowerCase();
  return normalized.startsWith('sb_secret_')
    || normalized.includes('service_role')
    || jwtRole(value) === 'service_role';
}

function publicSupabaseKey(value: string): boolean {
  return /^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(value) || jwtRole(value) === 'anon';
}

function placeholderHost(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'example.com'
      || host.endsWith('.example.com')
      || host === 'localhost'
      || host.endsWith('.invalid')
      || host.endsWith('.localhost')
      || host.endsWith('.test')
      || host.startsWith('example.')
      || host.startsWith('your-project.');
  } catch {
    return true;
  }
}

function productionSupabaseProjectUrl(value: string): boolean {
  try {
    return /^[a-z0-9]{20}$/.test(new URL(value).hostname.split('.')[0] ?? '');
  } catch {
    return false;
  }
}

function placeholderValue(value: string): boolean {
  return /(?:^|[-_])(example|placeholder|replace|changeme|your[-_])(?:$|[-_])/i.test(value);
}

function cloudflareTestSiteKey(value: string): boolean {
  return /^[123]x0{20,}/i.test(value);
}

function placeholderEmail(value: string): boolean {
  const domain = value.split('@')[1]?.toLowerCase() ?? '';
  return domain === 'example.com'
    || domain === 'localhost'
    || domain.endsWith('.example.com')
    || domain.endsWith('.invalid')
    || domain.endsWith('.localhost')
    || domain.endsWith('.test');
}

export function parseHostedAccessConfig(environment: HostedEnvironment): HostedAccessConfigResult {
  const enabled = hostedModeEnabled(environment.VITE_HOSTED_ACCESS_ENABLED);
  const supabaseUrl = trimmedString(environment.VITE_SUPABASE_URL).replace(/\/$/, '');
  const supabaseAnonKey = trimmedString(environment.VITE_SUPABASE_ANON_KEY);
  const turnstileSiteKey = trimmedString(environment.VITE_TURNSTILE_SITE_KEY);
  const billingPriceLabel = trimmedString(environment.VITE_BILLING_PRICE_LABEL)
    || DEFAULT_BILLING_PRICE_LABEL;
  const supportEmail = trimmedString(environment.VITE_SUPPORT_EMAIL) || null;
  const privacyUrl = trimmedString(environment.VITE_PRIVACY_URL);
  const termsUrl = trimmedString(environment.VITE_TERMS_URL);
  const production = environment.PROD === true
    || trimmedString(environment.MODE).toLowerCase() === 'production';
  const errors: string[] = [];

  if (enabled && !validSupabaseUrl(supabaseUrl)) {
    errors.push('VITE_SUPABASE_URL must be a valid https://*.supabase.co project URL.');
  }

  if (enabled && supabaseAnonKey.length < 20) {
    errors.push('VITE_SUPABASE_ANON_KEY is missing or invalid.');
  }

  if (enabled && secretSupabaseKey(supabaseAnonKey)) {
    errors.push('VITE_SUPABASE_ANON_KEY must be an anon or publishable key, never a secret/service-role key.');
  }

  if (enabled && turnstileSiteKey.length < 10) {
    errors.push('VITE_TURNSTILE_SITE_KEY is missing or invalid.');
  }

  if (enabled && supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
    errors.push('VITE_SUPPORT_EMAIL must be an email address when provided.');
  }

  if (enabled && !validPublicHttpsUrl(privacyUrl)) {
    errors.push('VITE_PRIVACY_URL must be a published HTTPS URL.');
  }

  if (enabled && !validPublicHttpsUrl(termsUrl)) {
    errors.push('VITE_TERMS_URL must be a published HTTPS URL.');
  }

  if (enabled && production) {
    if (!publicSupabaseKey(supabaseAnonKey)) {
      errors.push('Production hosted access requires a Supabase publishable key or legacy anon-role JWT.');
    }
    if (placeholderHost(supabaseUrl) || placeholderValue(supabaseAnonKey)) {
      errors.push('Production hosted access cannot use placeholder Supabase settings.');
    }
    if (!productionSupabaseProjectUrl(supabaseUrl)) {
      errors.push('Production VITE_SUPABASE_URL must contain the reviewed 20-character project ref.');
    }
    if (cloudflareTestSiteKey(turnstileSiteKey) || placeholderValue(turnstileSiteKey)) {
      errors.push('Production hosted access cannot use a Cloudflare Turnstile test or placeholder site key.');
    }
    if (turnstileSiteKey.length < 20) {
      errors.push('Production hosted access requires a real Cloudflare Turnstile site key.');
    }
    if (placeholderHost(privacyUrl) || placeholderHost(termsUrl)) {
      errors.push('Production hosted access requires real published Privacy and Terms URLs.');
    }
    if (supportEmail && placeholderEmail(supportEmail)) {
      errors.push('Production hosted access cannot use a placeholder support email.');
    }
  }

  return {
    config: {
      enabled,
      supabaseUrl,
      supabaseAnonKey,
      turnstileSiteKey,
      billingPriceLabel,
      supportEmail,
      privacyUrl,
      termsUrl,
    },
    errors,
  };
}

let cachedConfig: HostedAccessConfigResult | null = null;

export function hostedAccessConfig(): HostedAccessConfigResult {
  cachedConfig ??= parseHostedAccessConfig(import.meta.env);
  return cachedConfig;
}
