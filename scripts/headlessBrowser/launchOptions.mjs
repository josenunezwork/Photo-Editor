// One place that decides how scripts launch headless Chromium for WebGL work.
// On macOS, chrome-headless-shell draws WebGL2 on the CPU (SwiftShader) even with
// --enable-webgl; full Chromium (new headless) plus --use-angle=metal engages the GPU.
// GIMPSHOP_BROWSER_GPU=0 restores the software path for a diagnosis or a machine with no GPU.

/** True when launches should use the Metal GPU path. */
export function gpuBrowserEnabled(env = process.env, platform = process.platform) {
  return platform === 'darwin' && env.GIMPSHOP_BROWSER_GPU !== '0';
}

/**
 * Playwright launch options: `{ headless: true, channel?, args }`.
 * `args` are the caller's own flags; `channel` is the caller's channel, replaced by
 * 'chromium' on the GPU path. Spread the result into `chromium.launch(...)`.
 */
export function headlessLaunchOptions({ args = [], channel, env = process.env, platform = process.platform } = {}) {
  const gpu = gpuBrowserEnabled(env, platform);
  const software = platform === 'darwin' && !gpu ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [];
  const resolved = gpu ? 'chromium' : channel;
  return {
    headless: true,
    ...(resolved ? { channel: resolved } : {}),
    args: [...args, ...(gpu ? ['--use-angle=metal'] : software)],
  };
}
