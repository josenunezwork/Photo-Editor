// Ambient typings for the Launch Handler API, which the configured `lib` set does not ship. Only Chromium on a
// desktop computer delivers files through it, and only to the installed app, so callers must feature-detect.

interface LaunchParams {
  /** Empty for a launch that carries no file, such as a click on the app's icon. */
  readonly files?: readonly FileSystemHandle[];
  readonly targetURL?: string;
}

interface LaunchQueue {
  /** The browser holds every launch until a consumer is set, then delivers each one once. */
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

interface Window {
  readonly launchQueue?: LaunchQueue;
}
