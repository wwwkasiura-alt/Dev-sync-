import { clearGithubPat } from './secretStorage';

const SESSION_STORAGE_KEY = 'devsync_session_token';
const SESSION_HEADER = 'X-DevSync-Session';

const originalFetch = window.fetch.bind(window);
let sessionPromise: Promise<string> | null = null;

function clearStoredToken() {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // sessionStorage may be unavailable in hardened contexts
  }
}

async function forceFreshSession(): Promise<string> {
  clearStoredToken();
  if (!sessionPromise) {
    sessionPromise = requestSession().finally(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

function readStoredToken(): string {
  try {
    return sessionStorage.getItem(SESSION_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function storeToken(token: string) {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, token);
  } catch {
    // sessionStorage may be unavailable in hardened contexts
  }
}

async function requestSession(): Promise<string> {
  const response = await originalFetch('/api/session', {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Could not start a secure session (${response.status})`);
  }
  const data = await response.json().catch(() => ({}));
  const token = String(data?.token || '');
  if (token) storeToken(token);
  return token;
}

export async function ensureSession(): Promise<string> {
  const existing = readStoredToken();
  if (existing) return existing;
  if (!sessionPromise) {
    sessionPromise = requestSession().finally(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

function isInternalApi(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

function isSessionEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.pathname === '/api/session';
  } catch {
    return false;
  }
}

async function callWithToken(input: RequestInfo | URL, init: RequestInit | undefined, token: string): Promise<Response> {
  if (input instanceof Request) {
    const headers = new Headers(input.headers);
    headers.set(SESSION_HEADER, token);
    return originalFetch(new Request(input, { headers }), init);
  }
  const headers = new Headers(init?.headers || {});
  headers.set(SESSION_HEADER, token);
  return originalFetch(input, { ...init, headers, credentials: init?.credentials || 'include' });
}

async function isSessionRequired(res: Response): Promise<boolean> {
  if (res.status !== 401) return false;
  const clone = res.clone();
  try {
    const data = await clone.json();
    return data?.code === 'SESSION_REQUIRED';
  } catch {
    return false;
  }
}

const sessionAwareFetch: typeof window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
      ? input.toString()
      : input.url;

  if (!isInternalApi(url) || isSessionEndpoint(url)) {
    return originalFetch(input, init);
  }

  let token = '';
  try {
    token = await ensureSession();
  } catch {
    // Let the API return its normal 401; the UI can surface a retry.
  }

  if (!token) return originalFetch(input, init);

  const first = await callWithToken(input, init, token);
  if (!(await isSessionRequired(first))) {
    return first;
  }

  // Server restarted / session store wiped: get a fresh session and retry once.
  try {
    const freshToken = await forceFreshSession();
    if (freshToken) {
      return await callWithToken(input, init, freshToken);
    }
  } catch {
    // fall through and return the original 401
  }

  return first;
};

// Revoke the current session server-side and clear local session + PAT material.
export async function logoutSession(): Promise<void> {
  const token = readStoredToken();
  try {
    await originalFetch('/api/session/logout', {
      method: 'POST',
      credentials: 'include',
      headers: token
        ? { [SESSION_HEADER]: token, Accept: 'application/json' }
        : { Accept: 'application/json' },
    });
  } catch {
    // best-effort: still clear local state below
  }
  clearStoredToken();
  sessionPromise = null;
  clearGithubPat();
}

window.fetch = sessionAwareFetch;
