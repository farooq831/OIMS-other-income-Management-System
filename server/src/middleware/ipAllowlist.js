import net from 'node:net';
import { AppError } from '../errors.js';

// Builds a checker from entries like "192.168.1.0/24", "10.0.0.5" or "2001:db8::/32".
// An empty list means the allowlist is off.
export function buildAllowlist(entries) {
  if (!entries.length) return null;
  const list = new net.BlockList();
  for (const raw of entries) {
    const [address, prefix] = raw.split('/');
    const type = net.isIPv6(address) ? 'ipv6' : net.isIPv4(address) ? 'ipv4' : null;
    if (!type) throw new Error(`IP_ALLOWLIST: "${raw}" is not an IP address or range.`);
    if (prefix === undefined) list.addAddress(address, type);
    else {
      const bits = Number(prefix);
      const max = type === 'ipv4' ? 32 : 128;
      if (!Number.isInteger(bits) || bits < 0 || bits > max) throw new Error(`IP_ALLOWLIST: bad range "${raw}".`);
      list.addSubnet(address, bits, type);
    }
  }
  return (ip) => {
    if (!ip) return false;
    const plain = ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7)) ? ip.slice(7) : ip;
    const type = net.isIPv4(plain) ? 'ipv4' : net.isIPv6(plain) ? 'ipv6' : null;
    return type ? list.check(plain, type) : false;
  };
}

export function ipAllowlist(entries) {
  const allowed = buildAllowlist(entries);
  return (req, _res, next) => {
    if (!allowed || allowed(req.ip)) return next();
    next(new AppError(403, 'IP_NOT_ALLOWED', 'This system can only be used from campus computers.'));
  };
}
