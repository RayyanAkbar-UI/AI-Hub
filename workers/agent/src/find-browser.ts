import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const WINDOWS = [
  ['Google', 'Chrome', 'Application', 'chrome.exe'],
  ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
] as const;

const FIXED: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    '/usr/bin/chromium',
  ],
};

/** Where a Chromium can be. The last one is there only on a computer that runs the browser tests. */
const candidates = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly string[] => {
  const folders = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA];
  const windows = folders.flatMap((folder) =>
    folder ? WINDOWS.map((parts) => join(folder, ...parts)) : [],
  );
  return [...(platform === 'win32' ? windows : (FIXED[platform] ?? [])), chromium.executablePath()];
};

/** A browser that is installed already. AI Hub never downloads or installs one. */
export const findBrowser = (
  platform = process.platform,
  env = process.env,
  exists: (path: string) => boolean = existsSync,
): string | undefined => candidates(platform, env).find((path) => path !== '' && exists(path));
