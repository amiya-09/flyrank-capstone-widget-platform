import { BlockList, isIP } from 'node:net';

// Addresses no public geo service can place: this machine, home and office networks,
// carrier-grade NAT, link-local. Asking about them only wastes the free quota.
const notLocatable = new BlockList();
notLocatable.addSubnet('0.0.0.0', 8, 'ipv4');
notLocatable.addSubnet('10.0.0.0', 8, 'ipv4');
notLocatable.addSubnet('100.64.0.0', 10, 'ipv4');
notLocatable.addSubnet('127.0.0.0', 8, 'ipv4');
notLocatable.addSubnet('169.254.0.0', 16, 'ipv4');
notLocatable.addSubnet('172.16.0.0', 12, 'ipv4');
notLocatable.addSubnet('192.168.0.0', 16, 'ipv4');
notLocatable.addAddress('::', 'ipv6');
notLocatable.addAddress('::1', 'ipv6');
notLocatable.addSubnet('fc00::', 7, 'ipv6');
notLocatable.addSubnet('fe80::', 10, 'ipv6');

// True when the IP is worth sending to a geo provider.
export function isLocatableIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 0) return false;
  return !notLocatable.check(ip, version === 4 ? 'ipv4' : 'ipv6');
}
