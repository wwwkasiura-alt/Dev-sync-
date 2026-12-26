import { describe, it, expect, vi, afterEach } from 'vitest';
import { isPrivateIp, normalizeBaseUrl, assertHostResolvesPublic, safeFetch } from './ssrf';

describe('isPrivateIp', () => {
  it('blocks private / reserved IPv4 ranges', () => {
    expect(isPrivateIp('127.0.0.1')).toBe(true);
    expect(isPrivateIp('10.1.2.3')).toBe(true);
    expect(isPrivateIp('192.168.0.1')).toBe(true);
    expect(isPrivateIp('172.16.0.1')).toBe(true);
    expect(isPrivateIp('172.31.255.1')).toBe(true);
    expect(isPrivateIp('169.254.169.254')).toBe(true); // cloud metadata
    expect(isPrivateIp('100.64.0.1')).toBe(true); // CGNAT
    expect(isPrivateIp('0.0.0.0')).toBe(true);
    expect(isPrivateIp('192.0.0.1')).toBe(true);
    expect(isPrivateIp('198.18.0.1')).toBe(true);
  });

  it('allows public IPv4', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('1.1.1.1')).toBe(false);
    expect(isPrivateIp('172.32.0.1')).toBe(false); // just outside 172.16/12
    expect(isPrivateIp('172.15.0.1')).toBe(false);
  });

  it('blocks private / reserved IPv6 (incl. IPv4-mapped)', () => {
    expect(isPrivateIp('::1')).toBe(true);
    expect(isPrivateIp('::')).toBe(true);
    expect(isPrivateIp('fc00::1')).toBe(true);
    expect(isPrivateIp('fd12::1')).toBe(true);
    expect(isPrivateIp('fe80::1')).toBe(true);
    expect(isPrivateIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateIp('::ffff:10.0.0.1')).toBe(true);
  });

  it('allows public IPv6', () => {
    expect(isPrivateIp('2001:4860:4860::8888')).toBe(false);
  });
});

describe('normalizeBaseUrl', () => {
  const blocked = [
    'https://169.254.169.254/v1',
    'https://[::ffff:127.0.0.1]/v1',
    'https://2130706433/v1', // decimal 127.0.0.1
    'https://0x7f.0.0.1/v1', // hex
    'https://0177.0.0.1/v1', // octal
    'https://127.0.0.1/v1',
    'https://10.0.0.1/v1',
    'https://192.168.1.1/v1',
    'https://172.16.0.1/v1',
    'https://localhost/v1',
    'https://foo.local/v1',
    'https://foo.internal/v1',
    'http://api.openai.com/v1', // not HTTPS
    'not a url',
  ];

  it.each(blocked)('blocks %s', (url) => {
    expect(() => normalizeBaseUrl(url)).toThrow();
  });

  it('allows public HTTPS providers', () => {
    expect(normalizeBaseUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('https://api.anthropic.com')).toBe('https://api.anthropic.com');
    expect(normalizeBaseUrl('https://api.openai.com/v1/')).toBe('https://api.openai.com/v1'); // trailing slash trimmed
  });
});

describe('assertHostResolvesPublic', () => {
  it('rejects literal private IPs without network', async () => {
    await expect(assertHostResolvesPublic('169.254.169.254')).rejects.toThrow();
    await expect(assertHostResolvesPublic('127.0.0.1')).rejects.toThrow();
    await expect(assertHostResolvesPublic('::1')).rejects.toThrow();
  });

  it('accepts literal public IPs without network', async () => {
    await expect(assertHostResolvesPublic('8.8.8.8')).resolves.toBeUndefined();
  });
});

describe('safeFetch redirect re-validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('blocks a redirect that lands on a private IP', async () => {
    const redirectResponse = {
      status: 302,
      headers: new Headers({ location: 'https://10.0.0.1/internal' }),
    } as unknown as Response;
    vi.stubGlobal('fetch', vi.fn(async () => redirectResponse));

    // Start on a literal public IP so no DNS is required; the redirect target is private.
    await expect(safeFetch('https://8.8.8.8/start')).rejects.toThrow();
  });

  it('follows a redirect to another public host', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 302,
        headers: new Headers({ location: 'https://9.9.9.9/v1/models' }),
      })
      .mockResolvedValueOnce({ status: 200, headers: new Headers() });
    vi.stubGlobal('fetch', fetchMock);

    const res = await safeFetch('https://8.8.8.8/start');
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});