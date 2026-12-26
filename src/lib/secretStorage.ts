// P0 security: GitHub PAT storage.
// Default is sessionStorage (cleared when the tab closes) so a stolen/persistent
// localStorage copy is not the norm. Users can opt in to "remember on this device"
// (localStorage). A legacy localStorage PAT is migrated to sessionStorage on read.

const PAT_KEY = 'codesquad_github_pat_v1';
const REMEMBER_KEY = 'codesquad_github_pat_remember_v1';
const E2B_KEY = 'codesquad_e2b_key_v1';

export function getGithubPat(): string {
  try {
    const session = sessionStorage.getItem(PAT_KEY);
    if (session) return session;
    const legacy = localStorage.getItem(PAT_KEY);
    if (legacy) {
      // Migrate legacy persistent token into the tab-scoped store.
      sessionStorage.setItem(PAT_KEY, legacy);
      localStorage.removeItem(PAT_KEY);
      localStorage.setItem(REMEMBER_KEY, '0');
      return legacy;
    }
    return '';
  } catch {
    return '';
  }
}

export function setGithubPat(token: string, remember: boolean): void {
  try {
    sessionStorage.removeItem(PAT_KEY);
    localStorage.removeItem(PAT_KEY);
    const trimmed = (token || '').trim();
    if (!trimmed) {
      localStorage.setItem(REMEMBER_KEY, '0');
      return;
    }
    if (remember) {
      localStorage.setItem(PAT_KEY, trimmed);
      localStorage.setItem(REMEMBER_KEY, '1');
    } else {
      sessionStorage.setItem(PAT_KEY, trimmed);
      localStorage.setItem(REMEMBER_KEY, '0');
    }
  } catch {
    // storage unavailable; token stays in memory only
  }
}

export function clearGithubPat(): void {
  try {
    sessionStorage.removeItem(PAT_KEY);
    localStorage.removeItem(PAT_KEY);
    localStorage.setItem(REMEMBER_KEY, '0');
  } catch {
    // ignore
  }
}

export function isGithubPatRemembered(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) === '1';
  } catch {
    return false;
  }
}

// E2B API key: sessionStorage by default (tab-scoped). A legacy localStorage key
// is migrated to sessionStorage on first read and removed.
export function getE2BKey(): string {
  try {
    const session = sessionStorage.getItem(E2B_KEY);
    if (session) return session.trim();
    const legacy = localStorage.getItem(E2B_KEY);
    if (legacy) {
      sessionStorage.setItem(E2B_KEY, legacy);
      localStorage.removeItem(E2B_KEY);
      return legacy.trim();
    }
    return '';
  } catch {
    return '';
  }
}

export function setE2BKey(key: string): void {
  try {
    sessionStorage.removeItem(E2B_KEY);
    localStorage.removeItem(E2B_KEY);
    const trimmed = (key || '').trim();
    if (trimmed) {
      sessionStorage.setItem(E2B_KEY, trimmed);
    }
  } catch {
    // storage unavailable; key stays in memory only
  }
}

export function clearE2BKey(): void {
  try {
    sessionStorage.removeItem(E2B_KEY);
    localStorage.removeItem(E2B_KEY);
  } catch {
    // ignore
  }
}