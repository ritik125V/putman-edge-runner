/**
 * Validates outbound request URLs to prevent SSRF against loopback,
 * link-local metadata endpoints, and private RFC1918 / ULA networks.
 */

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!normalized.includes(':')) return false;
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (isPrivateIpv4(mapped)) return true;
    // URL parser normalizes ::ffff:127.0.0.1 to ::ffff:7f00:1
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        if (isPrivateIpv4(ipv4)) return true;
      }
    }
  }
  const firstSegment = normalized.split(':')[0];
  if (firstSegment.startsWith('fc') || firstSegment.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(firstSegment)) return true;
  return false;
}

export function validateTargetUrl(
  rawUrl: string,
  options: { allowPrivateTargets?: boolean } = {}
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid target URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      reason: `Unsupported URL protocol "${parsed.protocol}". Only http: and https: are allowed.`,
    };
  }

  if (options.allowPrivateTargets) {
    return { ok: true, url: parsed };
  }

  const hostname = parsed.hostname.replace(/\.$/, '').toLowerCase();
  if (!hostname) {
    return { ok: false, reason: 'Target URL is missing a hostname' };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      ok: false,
      reason: `Blocked private or local target "${hostname}". Run localhost requests directly in Putman browser or Desktop.`,
    };
  }

  // Block integer/hex IP encodings (e.g., 2130706433 or 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return {
      ok: false,
      reason: 'Numeric or hex IP hostnames are blocked for security reasons.',
    };
  }

  if (isPrivateIpv4(hostname) || isBlockedIpv6(hostname)) {
    return {
      ok: false,
      reason: `Blocked private network target "${hostname}". Run private/LAN requests directly in Putman browser or Desktop.`,
    };
  }

  return { ok: true, url: parsed };
}
