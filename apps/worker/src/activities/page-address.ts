// Which addresses a page fetch may reach (PR #31 review, S2). Only public
// unicast addresses: every special-purpose IPv4 and IPv6 range is refused,
// checked with node:net's BlockList rather than hand-rolled prefixes.
import type { LookupAddress } from 'node:dns';
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const SPECIAL = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes 255.255.255.255
] as const) {
  SPECIAL.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  // IPv4-mapped addresses (::ffff:a.b.c.d) need no entry: BlockList checks
  // them against the IPv4 rules above (verified on Node 24), and an entry
  // here would match every IPv4 address the same way.
  ['::', 96], // unspecified, loopback and IPv4-compatible (::7f00:1)
  ['64:ff9b::', 96], // NAT64, embeds an IPv4 address
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocol assignments (Teredo, ORCHID, ...)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, embeds an IPv4 address
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local: fe80 through febf
  ['fec0::', 10], // deprecated site-local
  ['ff00::', 8], // multicast
] as const) {
  SPECIAL.addSubnet(net, prefix, 'ipv6');
}

/** True for any address that is not public unicast. Non-addresses count as special. */
export function isSpecialAddress(address: string): boolean {
  const a = address.replace(/^\[|\]$/g, '');
  const family = isIP(a);
  if (family === 0) return true;
  return SPECIAL.check(a, family === 4 ? 'ipv4' : 'ipv6');
}

/** A host name with any trailing dot removed and lower-cased ("localhost." is localhost). */
export function normalizeHost(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
}

/** Names that are local by definition, before any DNS. */
export function isLocalName(hostname: string): boolean {
  const h = normalizeHost(hostname);
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.home.arpa')
  );
}

/** Resolves a host name to its addresses (injected so tests never touch DNS). */
export type HostLookup = (hostname: string) => Promise<string[]>;

/** The production lookup: every A/AAAA address the system resolver returns. */
export const systemLookup: HostLookup = async (hostname) =>
  (await dnsLookup(hostname, { all: true })).map((a) => a.address);

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A `net.connect`-style lookup that resolves once and hands the connection
 * only addresses that passed the check: every address must be public, or
 * the connection fails. Used as the page fetch's dispatcher lookup, so the
 * address that is checked is the address that is connected to — no second,
 * independent resolution for DNS rebinding to exploit. Fails closed: a
 * lookup error or an empty answer is an error, never a pass.
 */
export function checkedLookup(resolve: HostLookup) {
  return (hostname: string, options: { all?: boolean } | number | undefined, callback: LookupCallback): void => {
    resolve(normalizeHost(hostname)).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some(isSpecialAddress)) {
          const err: NodeJS.ErrnoException = new Error(`${hostname} does not resolve to public addresses only`);
          err.code = 'EADDRBLOCKED';
          callback(err, []);
          return;
        }
        const list = addresses.map((address) => ({ address, family: isIP(address) }));
        if (typeof options === 'object' && options?.all) callback(null, list);
        else callback(null, list[0]?.address ?? '', list[0]?.family);
      },
      (err: NodeJS.ErrnoException) => callback(err, []),
    );
  };
}
