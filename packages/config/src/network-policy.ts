export class NetworkBlockedError extends Error {
  constructor(target: string) {
    super(`Blocked outbound network access to ${target}. Mock mode only allows loopback.`);
    this.name = 'NetworkBlockedError';
  }
}

export const isLoopbackHost = (host: string): boolean => {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (name === 'localhost' || name === '::1') return true;
  const octets = name.split('.');
  return (
    octets.length === 4 &&
    octets[0] === '127' &&
    octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
  );
};
