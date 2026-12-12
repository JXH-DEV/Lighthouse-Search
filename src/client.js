// Works out the visitor's address, which the rate limit counts by.
import { BlockList, isIP } from 'node:net';

const internal = new BlockList();
for (const [network, prefix] of [['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10]]) {
  internal.addSubnet(network, prefix, 'ipv4');
}
internal.addAddress('::1', 'ipv6');
internal.addSubnet('fc00::', 7, 'ipv6');
internal.addSubnet('fe80::', 10, 'ipv6');

export function isInternal(address) {
  const plain = String(address).replace(/^::ffff:(?=\d+\.)/i, '');
  const family = isIP(plain);
  return family !== 0 && internal.check(plain, family === 4 ? 'ipv4' : 'ipv6');
}

// Anyone can fake X-Forwarded-For, so it is only read as far as TRUST_PROXY says.
//   "private": proxies sit on a private network. Read from the end and take the first public
//              address. Use this when you don't know how many proxies there are.
//   a number:  that many proxies of ours each add one entry.
export function clientAddress(socket, forwardedFor, trust) {
  const chain = String(forwardedFor ?? '').split(',').map(entry => entry.trim()).filter(Boolean);
  if (trust === 'private') {
    // a request that didn't come through an internal proxy speaks for itself
    if (!isInternal(socket)) return socket;
    for (const address of chain.reverse()) {
      if (!isIP(address)) break;
      if (!isInternal(address)) return address;
    }
    return socket;
  }
  const hops = Number(trust) || 0;
  return (hops > 0 && chain.at(-hops)) || socket;
}
