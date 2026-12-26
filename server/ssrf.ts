import net from 'net';
import dns from 'dns';

// --- P0 security: SSRF-hardened AI base URL validation ---
// Blocks private/reserved ranges (incl. cloud metadata 169.254.169.254, IPv4-mapped
// IPv6, CGNAT, benchmark, ULA/link-local) and resolves DNS to validate every address.

// Convert the embedded IPv4 of an IPv4-mapped/compatible IPv6 address to dotted
// decimal. Handles both dotted (`::ffff:127.0.0.1`) and hex (`::ffff:7f00:1`) forms.
function ipv4EmbeddedToDotted(suffix: string): string | null {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(suffix)) return suffix;
  const groups = suffix.split(':');
  if (groups.length === 2 && /^[0-9a-f]{1,4}$/i.test(groups[0]) && /^[0-9a-f]{1,4}$/i.test(groups[1])) {
    const hi = parseInt(groups[0], 16);
    const lo = parseInt(groups[1], 16);
    const n = (((hi << 16) | lo) >>> 0);
    return `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;
  }
  return null;
}

export function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local + cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 192 && b === 0) return true; // 192.0.0.0/24
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true; // unspecified + loopback
    if (/^f[cd]/.test(lower)) return true; // fc00::/7 ULA (fc00::/8 + fd00::/8)
    if (/^fe[89ab]/.test(lower)) return true; // fe80::/10 link-local
    const mapped = lower.match(/^::ffff:(.+)$/); // IPv4-mapped (dotted or hex)
    if (mapped) {
      const dotted = ipv4EmbeddedToDotted(mapped[1]);
      if (dotted) return isPrivateIp(dotted);
    }
    const compat = lower.match(/^::(.+)$/); // IPv4-compatible (deprecated)
    if (compat && compat[1] !== '') {
      const dotted = ipv4EmbeddedToDotted(compat[1]);
      if (dotted) return isPrivateIp(dotted);
    }
    return false;
  }
  return false;
}

export function isBlockedHostname(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h.endsWith('.local') || h.endsWith('.internal')) return true;
  return false;
}

export function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

export function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('AI base URL is not a valid URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('AI base URL must use HTTPS');
  }
  const host = stripBrackets(parsed.hostname.toLowerCase());
  if (isBlockedHostname(host)) {
    throw new Error('AI base URL host is not allowed');
  }
  // Literal IPs (incl. decimal/hex/octal forms Node normalizes to dotted-decimal).
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error('AI base URL resolves to a private address');
  }
  return trimmed;
}

// Resolve a hostname and reject if ANY resolved address is private (SSRF guard).
export async function assertHostResolvesPublic(host: string): Promise<void> {
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('AI base URL resolves to a private address');
    return;
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('AI base URL host could not be resolved');
  }
  if (!addresses || addresses.length === 0) {
    throw new Error('AI base URL host could not be resolved');
  }
  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new Error('AI base URL resolves to a private address');
    }
  }
}

// fetch() wrapper that validates the target, disables automatic redirects, and
// re-validates every redirect hop (max 3) so a public URL cannot bounce to an
// internal one.
export async function safeFetch(url: string, init: RequestInit = {}, maxRedirects = 3): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      throw new Error('AI request target is not a valid URL');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('AI base URL must use HTTPS');
    }
    const host = stripBrackets(parsed.hostname.toLowerCase());
    if (isBlockedHostname(host)) {
      throw new Error('AI request target host is not allowed');
    }
    await assertHostResolvesPublic(host);
    const response = await fetch(current, { ...init, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response;
      current = new URL(location, current).toString();
      continue;
    }
    return response;
  }
  throw new Error('Too many AI redirects');
}