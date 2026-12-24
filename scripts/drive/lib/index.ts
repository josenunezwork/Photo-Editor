// The `app:drive` library, for an agent's own script: the same pieces the CLI uses.
export { DRIVE_USAGE, parseDriveArgs, type DriveOptions } from './args';
export { cachesToDelete, chromiumArgs, launchDriveBrowser, seedFileFrom, sliderTrackBox, type DriveBrowser, type DriveBrowserOptions } from './browser';
export { EgressLog, blockedHostsLine, egressArgs, startEgressProxy, watchEgress, type EgressProxy } from './egress';
export { isDriveLoopbackHost, isLocalRequestUrl, parseAllowHost, refuseHeldOutPath, refuseOutDir, requireDriveUrl } from './guards';
export { Pointer, easedPath, installDriveCursor, realClock, type DriveClock, type DriveMouse } from './pointer';
export { NO_DRIVER_MESSAGE, emptyRunEvents, runScenario, type Box, type DrivePage, type DrivePicture, type DriverCalls, type RunEvents, type RunRecord, type SeedFile } from './runner';
export { DRIVE_STEP_KINDS, SCENARIO_SCHEMA, parseScenario, validateScenario, type DriveScenario, type DriveStep } from './scenario';
export { driveScenario, listScenarios, loadScenario, readSample, REPO_ROOT, type DriveScript, type DriveScriptTools } from './session';
export { devServerCommand, freeLoopbackPort, startDevServer, type DevServer } from './server';
export { pairPictures, pairSheet, pickFrames, stripSheet, type PicturePair, type SheetHtml, type TimedFrame } from './sheet';
