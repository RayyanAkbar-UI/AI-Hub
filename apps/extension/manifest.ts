import { catalogs } from '@ai-hub/i18n';

/**
 * Written into the build as manifest.json. Every permission is one that ADR-019 names. A test
 * compares the built file with that list, so nothing can be added unnoticed.
 */
export const createManifest = (version: string): Record<string, unknown> => ({
  manifest_version: 3,
  name: 'AI Hub',
  // Chrome shows it in its own list. It can't follow the switch of the extension, so it stays in
  // the default language of the product.
  description: catalogs.id['extension.description'],
  version,
  // `Tab.frozen`, which the search for a tab of AI Hub needs.
  minimum_chrome_version: '132',
  // Text from a private window must not reach a normal one.
  incognito: 'not_allowed',
  permissions: ['activeTab', 'scripting', 'storage'],
  optional_host_permissions: ['http://127.0.0.1/*'],
  action: { default_popup: 'popup.html', default_title: 'AI Hub' },
  content_security_policy: {
    extension_pages: [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self'",
      "font-src 'self'",
      "connect-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
  },
});
