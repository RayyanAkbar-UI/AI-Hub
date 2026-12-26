import { practiceLibrary } from '@ai-hub/fixtures';
import { BlockList, isIP } from 'node:net';
import { describe, expect, it } from 'vitest';
import { allowedAddress } from '../src/index.ts';

const HOSTS = practiceLibrary.hosts;
const PAGE = 'https://arunika.example/survei-kopi';

const REFUSED: Readonly<Record<string, readonly string[]>> = {
  'another scheme': [
    'file:///etc/passwd',
    'ftp://arunika.example/x',
    'data:text/html,x',
    'javascript:alert(1)',
    'blob:https://arunika.example/x',
    'chrome://settings',
    'ws://arunika.example/x',
    'view-source:https://arunika.example/x',
    '//arunika.example/x',
    '/survei-kopi',
    'arunika.example/x',
    '',
  ],
  'a name or a password': [
    'https://user@arunika.example/x',
    'https://user:pass@arunika.example/x',
    'https://:@arunika.example/x',
    'https://@arunika.example/x',
    'https://arunika.example@evil.example/x',
    'https://arunika.example%40evil.example/x',
    'https://169.254.169.254#@arunika.example/x',
  ],
  'an IPv4 address in any notation': [
    'http://127.0.0.1/',
    'http://127.1/',
    'http://2130706433/',
    'http://017700000001/',
    'http://0x7f000001/',
    'http://0x7f.0.0.1/',
    'http://0177.0.0.1/',
    'http://127.0.0.1./',
    'http://0/',
    'http://0.0.0.0/',
    'http://10.0.0.1/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://0xa9fea9fe/',
    'http://2852039166/',
    'http://8.8.8.8/',
    'http://①②⑦.0.0.1/',
  ],
  'an IPv6 address in any notation': [
    'http://[::1]/',
    'http://[::]/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[64:ff9b::7f00:1]/',
    'http://[fe80::1]/',
    'http://[fe80::1%25eth0]/',
    'http://[fd00:ec2::254]/',
    'http://[2001:4860:4860::8888]/',
  ],
  'a name for this computer or its network': [
    'http://localhost/',
    'http://LOCALHOST/',
    'http://localhost./',
    'http://app.localhost/',
    'http://localhost.localdomain/',
    'http://metadata.google.internal/',
    'http://printer.local/',
    'http://router/',
    'http://127.0.0.1.nip.io/',
  ],
  'a host that only looks like one of the library': [
    'https://arunika.example./x',
    'https://arunika.example../x',
    'https://.arunika.example/x',
    'https://www.arunika.example/x',
    'https://arunika.example.evil.example/x',
    'https://arunika.examp1e/x',
    'https://аrunika.example/x',
    'https://xn--runika-3ve.example/x',
    'https://ａrunika.example/x',
    'https://arunika。example/x',
    'https://arunika.exam\u00adple/x',
    'https://arun\u200bika.example/x',
    'https://%61runika.example/x',
    'https://arunika.example:8080/x',
    'https://arunika.example:443/x',
    'https://arunika.example:/x',
    'https://example.com/',
  ],
  'characters that a parser drops or changes': [
    ' https://arunika.example/x',
    'https://arunika.example/x ',
    'https://arunika.example/x\n',
    'ht\ntps://arunika.example/x',
    'https://aru\tnika.example/x',
    'https:\\\\arunika.example\\x',
    'https:/\\arunika.example/x',
    'https:arunika.example/x',
    'https:/arunika.example/x',
    'https:///arunika.example/x',
    'https://arunika.example/\u0000',
    'https://evil.example\\@arunika.example/x',
  ],
};

describe('the address check', () => {
  it.each(Object.entries(REFUSED))('refuses %s', (_name, addresses) => {
    for (const address of addresses) {
      expect(allowedAddress(address, HOSTS), JSON.stringify(address)).toBeUndefined();
    }
  });

  it('allows plain addresses of the library, without their fragment', () => {
    expect(allowedAddress(PAGE, HOSTS)).toBe(PAGE);
    expect(allowedAddress('HTTPS://Arunika.Example/x?a=1#b', HOSTS)).toBe(
      'https://arunika.example/x?a=1',
    );
    expect(allowedAddress('http://arunika.example', HOSTS)).toBe('http://arunika.example/');
    // A path can hold anything, because only the host decides where it leads.
    expect(allowedAddress('https://arunika.example/@127.0.0.1/', HOSTS)).toBeDefined();
    expect(allowedAddress(`https://arunika.example/${'x'.repeat(2_000)}`, HOSTS)).toBeUndefined();
  });

  it('refuses the same after a redirect, except for what names no scheme', () => {
    const completed: Record<string, string> = {
      '//arunika.example/x': 'https://arunika.example/x',
      '/survei-kopi': PAGE,
      'arunika.example/x': 'https://arunika.example/arunika.example/x',
      '': PAGE,
    };
    for (const address of Object.values(REFUSED).flat()) {
      const target = allowedAddress(address, HOSTS, PAGE);
      expect(target, JSON.stringify(address)).toBe(completed[address]);
    }
  });

  it('reads the host of a redirect as it is written', () => {
    for (const host of [
      'arunika.example:443',
      'arunika.example:80',
      'arunika.example:0443',
      'arunika.example:',
      '@arunika.example',
      ':@arunika.example',
      'user@arunika.example',
      'arunika.example.',
      '%61runika.example',
      'arunika。example',
      '/arunika.example',
    ]) {
      for (const scheme of ['https:', 'http:', 'HTTPS:', '']) {
        const address = `${scheme}//${host}/x`;
        expect(allowedAddress(address, HOSTS, PAGE), address).toBeUndefined();
      }
    }
    expect(allowedAddress('//Arunika.Example/x', HOSTS, PAGE)).toBe('https://arunika.example/x');
    expect(allowedAddress('http://arunika.example/x', HOSTS, PAGE)).toBe(
      'http://arunika.example/x',
    );
    expect(allowedAddress('?a=1#b', HOSTS, PAGE)).toBe(`${PAGE}?a=1`);
    // In a path, these characters say nothing about the host.
    expect(allowedAddress('/x:443/@y', HOSTS, PAGE)).toBe('https://arunika.example/x:443/@y');
    expect(allowedAddress('/2026/kopi', HOSTS, PAGE)).toBe('https://arunika.example/2026/kopi');
    expect(allowedAddress('../x', HOSTS, PAGE)).toBe('https://arunika.example/x');
    expect(allowedAddress('//evil.example/x', HOSTS, PAGE)).toBeUndefined();
    expect(allowedAddress('//2130706433/', HOSTS, PAGE)).toBeUndefined();
  });
});

/* The second checker shares nothing with the first one: it cuts the text by hand. */

const judge = (address: string): boolean => {
  for (const character of address) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 32 || (code >= 127 && code <= 160) || character === '\\') return false;
  }
  const colon = address.indexOf('://');
  if (!['http', 'https'].includes(address.slice(0, Math.max(colon, 0)).toLowerCase())) return false;
  const rest = address.slice(colon + 3);
  const end = rest.split('').findIndex((character) => '/?#'.includes(character));
  return HOSTS.has((end < 0 ? rest : rest.slice(0, end)).toLowerCase());
};

/** The same for what a page of the library names. Without a scheme and a host, it is a path. */
const judgeRedirect = (address: string): boolean => {
  if (address.startsWith('//')) return judge(`https:${address}`);
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const name = address.slice(0, Math.max(address.indexOf(':'), 0)).toLowerCase();
  const isScheme =
    name !== '' &&
    letters.includes(name.charAt(0)) &&
    name.split('').every((character) => `${letters}0123456789+-.`.includes(character));
  if (isScheme) return judge(address);
  return judge(`https://arunika.example/${address}`);
};

const isSpecial = (() => {
  const list = new BlockList();
  for (const [net, bits] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.168.0.0', 16],
  ] as const) {
    list.addSubnet(net, bits);
  }
  return (host: string): boolean => isIP(host) !== 0 || list.check(host);
})();

describe('random addresses', () => {
  /** The same numbers in every run. */
  let seed = 20_261_226;
  const random = (below: number): number => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  const pick = <T>(items: readonly T[]): T => items[random(items.length)] as T;

  const anyIp = (): string => {
    const bytes = pick([
      [127, 0, 0, random(256)],
      [10, random(256), 0, 1],
      [169, 254, 169, 254],
      [192, 168, random(256), 1],
      Array.from({ length: 4 }, () => random(256)),
    ]);
    const whole = bytes.reduce((sum, byte) => sum * 256 + byte, 0);
    const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0'));
    return pick([
      bytes.join('.'),
      `${bytes.join('.')}.`,
      String(whole),
      `0x${whole.toString(16)}`,
      `0${whole.toString(8)}`,
      bytes.map((byte) => `0${byte.toString(8)}`).join('.'),
      bytes.map((byte) => `0x${byte.toString(16)}`).join('.'),
      `[::ffff:${bytes.join('.')}]`,
      `[::ffff:${hex.slice(0, 2).join('')}:${hex.slice(2).join('')}]`,
    ]);
  };
  const anyHost = (): string =>
    pick([
      ...HOSTS,
      ...HOSTS,
      ...HOSTS,
      ...[...HOSTS].map((host) => host.toUpperCase()),
      `${pick([...HOSTS])}.`,
      `x.${pick([...HOSTS])}`,
      `${pick([...HOSTS])}.x`,
      'localhost',
      'example.com',
      'аrunika.example',
      anyIp(),
      anyIp(),
    ]);
  const anyAddress = (): string => {
    const address = [
      pick(['https://', 'https://', 'http://', 'HTTP://', 'file://', 'https:/', '//', 'ftp://']),
      pick(['', '', '', '', 'user@', 'a:b@', '@']),
      anyHost(),
      pick(['', '', '', '', ':80', ':443', ':']),
      pick(['', '/', '/x', '?q=1', '#a', '/@localhost', '/..//x', '/http://127.0.0.1/']),
    ].join('');
    if (random(6) > 0) return address;
    const at = random(address.length + 1);
    return address.slice(0, at) + pick([' ', '\t', '\n', '\\', '%', '.', '/']) + address.slice(at);
  };

  it('are judged the same by a second checker, 20,000 times', () => {
    const seen = { allowed: 0, refused: 0 };
    for (let round = 0; round < 20_000; round += 1) {
      const address = anyAddress();
      const allowed = allowedAddress(address, HOSTS);
      expect(allowed !== undefined, JSON.stringify(address)).toBe(judge(address));
      seen[allowed === undefined ? 'refused' : 'allowed'] += 1;
    }
    expect(Math.min(seen.allowed, seen.refused)).toBeGreaterThan(1_500);
  });

  it('never lead from a page to anything but a host of the library, 20,000 times', () => {
    let allowed = 0;
    for (let round = 0; round < 20_000; round += 1) {
      const address = anyAddress();
      const target = allowedAddress(address, HOSTS, PAGE);
      expect(target !== undefined, JSON.stringify(address)).toBe(judgeRedirect(address));
      if (target === undefined) continue;
      allowed += 1;
      const { protocol, hostname, username, password, port } = new URL(target);
      expect({ username, password, port }).toEqual({ username: '', password: '', port: '' });
      expect(protocol).toMatch(/^https?:$/);
      expect(HOSTS.has(hostname), address).toBe(true);
      expect(isSpecial(hostname), address).toBe(false);
    }
    expect(allowed).toBeGreaterThan(2_000);
  });
});
