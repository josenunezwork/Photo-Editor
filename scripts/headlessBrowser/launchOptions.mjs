// On macOS, chrome-headless-shell runs WebGL2 on CPU (SwiftShader) even with --enable-webgl.
// Full Chromium plus --use-angle=metal is required for GPU; GIMPSHOP_BROWSER_GPU=0 restores software.

export function gpuBrowserEnabled(env = process.env, platform = process.platform) {
  return platform === 'darwin' && env.GIMPSHOP_BROWSER_GPU !== '0';
}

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
