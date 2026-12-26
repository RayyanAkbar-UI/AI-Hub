/**
 * An address of the web in its plainest form: http or https, a name of at least two parts that
 * ends in letters, and nothing between it and the path. So there is no user name, no port, no
 * trailing dot, no Unicode, and no IP address in any notation: the last part of an IPv4 address
 * always has a digit, and an IPv6 address has brackets.
 */
const PLAIN = /^https?:\/\/((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})(?:[/?#]|$)/i;

/** Spaces, control characters and backslashes, which a URL parser drops or changes silently. */
// eslint-disable-next-line no-control-regex
const MISREAD = /[\u0000-\u0020\u007f-\u00a0\\]/;

/** An address that names its own scheme, whatever comes after it. */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const MAX_ADDRESS_CHARS = 2_000;

/**
 * The address that may be opened, without its fragment. Undefined if it may not. `base` is the page
 * that named it in a redirect. The rule does not list what is forbidden: only a plain name that is
 * in the library passes.
 */
export const allowedAddress = (
  address: string,
  hosts: ReadonlySet<string>,
  base?: string,
): string | undefined => {
  if (address.length > MAX_ADDRESS_CHARS || MISREAD.test(address)) return undefined;
  const url = URL.parse(address, base);
  if (!url) return undefined;
  // The text itself has to be plain, and not only what the parser makes of it: the parser drops the
  // usual port, for example. Only a path in a redirect names no host, so there the host is the one
  // of the page.
  let written = address;
  if (base !== undefined && !HAS_SCHEME.test(address)) {
    written = address.startsWith('//') ? new URL(base).protocol + address : url.href;
  }
  const host = PLAIN.exec(written)?.[1]?.toLowerCase();
  if (host === undefined || host !== url.hostname || !hosts.has(host)) return undefined;
  if (url.username !== '' || url.password !== '' || url.port !== '') return undefined;
  url.hash = '';
  return url.href;
};
