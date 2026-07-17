import { execFileSync } from 'node:child_process';

export type RuntimeEnvironment = Readonly<Record<string, string | undefined>>;
type CommandRunner = (command: string, args: readonly string[]) => void;

function productionPriceId(rawValue: string | undefined): string {
  const value = rawValue?.trim() ?? '';
  if (!/^price_[A-Za-z0-9]{8,}$/.test(value)) {
    throw new Error('STRIPE_PRICE_ID must be the reviewed production recurring Price ID.');
  }
  return value;
}

export function runtimeConfigurationSql(priceId: string): string {
  const validatedPriceId = productionPriceId(priceId);
  return `
do $gimpshop_runtime$
declare
  updated_rows integer;
begin
  update public.runtime_config
  set value = to_jsonb('${validatedPriceId}'::text)
  where key = 'stripe_paid_price_id';

  get diagnostics updated_rows = row_count;
  if updated_rows <> 1 then
    raise exception 'stripe_paid_price_id runtime row was not updated exactly once';
  end if;

  if not exists (
    select 1
    from public.runtime_config
    where key = 'stripe_paid_price_id'
      and value = to_jsonb('${validatedPriceId}'::text)
  ) then
    raise exception 'stripe_paid_price_id runtime verification failed';
  end if;
end
$gimpshop_runtime$;
`.trim();
}

function runSupabase(command: string, args: readonly string[]): void {
  execFileSync(command, [...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

export function configureHostedRuntime(
  environment: RuntimeEnvironment,
  commandRunner: CommandRunner = runSupabase,
): void {
  const priceId = productionPriceId(environment.STRIPE_PRICE_ID);
  commandRunner('supabase', [
    'db',
    'query',
    runtimeConfigurationSql(priceId),
    '--linked',
    '--output',
    'json',
    '--agent=no',
  ]);
}

function run(): void {
  try {
    configureHostedRuntime(process.env);
    console.log('Hosted runtime configuration synchronized and verified.');
  } catch (error) {
    const message = error instanceof Error && error.message.startsWith('STRIPE_PRICE_ID')
      ? error.message
      : 'Supabase rejected the hosted runtime configuration update.';
    console.error(`Hosted runtime configuration failed: ${message}`);
    process.exitCode = 1;
  }
}

if (!process.env.VITEST) run();
