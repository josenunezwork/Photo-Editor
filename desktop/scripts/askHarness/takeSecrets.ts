/** Everything secret leaves the environment at once and goes only to the one command that asks; what is started later (the program box, Python) cannot see it. */
export function takeSecrets(): NodeJS.ProcessEnv {
  const all = { ...process.env };
  for (const name of Object.keys(process.env)) if (/KEY|TOKEN|SECRET/u.test(name)) Reflect.deleteProperty(process.env, name);
  return all;
}
