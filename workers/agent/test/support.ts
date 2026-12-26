import type { FormValue, PracticeSite, SiteReply } from '@ai-hub/fixtures';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { findBrowser } from '../src/find-browser.ts';
import { launchBrowser, PROFILE_PREFIX, type LaunchedBrowser } from '../src/launch.ts';
import { createSession } from '../src/session.ts';

export const ORIGIN = 'https://uji.example';

/** Fails instead of skipping, because without a browser these tests would say nothing. */
export const browserPath = (): string => {
  const path = findBrowser();
  if (path === undefined) {
    throw new Error('These tests need Chrome, Edge or Chromium. See workers/agent/README.md');
  }
  return path;
};

export const html = (body: string, head = '<title>Halaman uji</title>'): SiteReply => ({
  kind: 'document',
  contentType: 'text/html; charset=utf-8',
  html: `<!doctype html><html lang="id"><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`,
});

export interface Submission {
  readonly url: string;
  readonly method: string;
  readonly values: readonly FormValue[];
}

/** A site of a test. It notes everything that reaches it. */
export const createSite = (
  pages: Readonly<Record<string, SiteReply>>,
  sent: SiteReply = html('<p>Diterima.</p>'),
) => {
  const opened: string[] = [];
  const submitted: Submission[] = [];
  const site: PracticeSite = {
    hosts: new Set(['uji.example']),
    open: async (url) => {
      opened.push(url);
      return pages[new URL(url).pathname] ?? { kind: 'missing' };
    },
    submit: async (form, values) => {
      submitted.push({ ...form, values });
      return sent;
    },
  };
  return { site, opened, submitted };
};

export const profileFolders = (): string[] =>
  readdirSync(tmpdir()).filter((name) => name.startsWith(PROFILE_PREFIX));

/** Processes of this computer whose command names this text. Only on Linux. */
export const processesWith = (text: string): string[] =>
  readdirSync('/proc').filter((id) => {
    if (!/^\d+$/.test(id)) return false;
    try {
      const command = readFileSync(`/proc/${id}/cmdline`, 'utf8');
      return command.includes(text) && !readFileSync(`/proc/${id}/stat`, 'utf8').includes(') Z ');
    } catch {
      return false;
    }
  });

/** Starts a browser with one page of the site already open. */
export const openSession = async (site: PracticeSite, signal = new AbortController().signal) => {
  const browser: LaunchedBrowser = await launchBrowser(browserPath());
  const session = await createSession(browser, site, signal);
  return { browser, session, page: browser.page };
};
