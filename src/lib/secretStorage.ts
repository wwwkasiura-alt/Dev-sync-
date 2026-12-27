// P0 security: GitHub PAT storage.
// Default is sessionStorage (cleared when the tab closes) so a stolen/persistent
// localStorage copy is not the norm. Users can opt in to "remember on this device"
// (localStorage). A legacy localStorage PAT is migrated to sessionStorage on read.

const PAT_KEY = 'codesquad_github_pat_v1';
const REMEMBER_KEY = 'codesquad_github_pat_remember_v1';
const E2B_KEY = 'codesquad_e2b_key_v1';
const E2B_REMEMBER_KEY = 'codesquad_e2b_key_remember_v1';
const AI_KEY = 'codesquad_ai_api_key_v1';
const AI_REMEMBER_KEY = 'codesquad_ai_api_key_remember_v1';
const AI_SETTINGS_KEY = 'codesquad_ai_settings_v1';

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

// E2B API key: sessionStorage by default (tab-scoped), opt-in "remember" via
// localStorage. A legacy localStorage key is migrated to sessionStorage on first
// read and removed.
export function getE2BKey(): string {
  try {
    const session = sessionStorage.getItem(E2B_KEY);
    if (session) return session.trim();
    const legacy = localStorage.getItem(E2B_KEY);
    if (legacy) {
      sessionStorage.setItem(E2B_KEY, legacy);
      localStorage.removeItem(E2B_KEY);
      localStorage.setItem(E2B_REMEMBER_KEY, '0');
      return legacy.trim();
    }
    return '';
  } catch {
    return '';
  }
}

export function setE2BKey(key: string, remember: boolean = false): void {
  try {
    sessionStorage.removeItem(E2B_KEY);
    localStorage.removeItem(E2B_KEY);
    const trimmed = (key || '').trim();
    if (!trimmed) {
      localStorage.setItem(E2B_REMEMBER_KEY, '0');
      return;
    }
    if (remember) {
      localStorage.setItem(E2B_KEY, trimmed);
      localStorage.setItem(E2B_REMEMBER_KEY, '1');
    } else {
      sessionStorage.setItem(E2B_KEY, trimmed);
      localStorage.setItem(E2B_REMEMBER_KEY, '0');
    }
  } catch {
    // storage unavailable; key stays in memory only
  }
}

export function clearE2BKey(): void {
  try {
    sessionStorage.removeItem(E2B_KEY);
    localStorage.removeItem(E2B_KEY);
    localStorage.setItem(E2B_REMEMBER_KEY, '0');
  } catch {
    // ignore
  }
}

export function isE2BKeyRemembered(): boolean {
  try {
    return localStorage.getItem(E2B_REMEMBER_KEY) === '1';
  } catch {
    return false;
  }
}

// AI provider API key: sessionStorage by default, opt-in "remember" via
// localStorage. A legacy plaintext key embedded in the AI settings blob is
// migrated out of localStorage on first read (baseUrl/model stay there).
export function getAiApiKey(): string {
  try {
    const session = sessionStorage.getItem(AI_KEY);
    if (session) return session.trim();
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const legacyKey = String(parsed?.apiKey || '').trim();
      if (legacyKey) {
        sessionStorage.setItem(AI_KEY, legacyKey);
        const cleaned = { ...parsed, apiKey: '' };
        localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(cleaned));
        localStorage.setItem(AI_REMEMBER_KEY, '0');
        return legacyKey;
      }
    }
    return '';
  } catch {
    return '';
  }
}

export function setAiApiKey(key: string, remember: boolean): void {
  try {
    sessionStorage.removeItem(AI_KEY);
    localStorage.removeItem(AI_KEY);
    const trimmed = (key || '').trim();
    if (!trimmed) {
      localStorage.setItem(AI_REMEMBER_KEY, '0');
      return;
    }
    if (remember) {
      localStorage.setItem(AI_KEY, trimmed);
      localStorage.setItem(AI_REMEMBER_KEY, '1');
    } else {
      sessionStorage.setItem(AI_KEY, trimmed);
      localStorage.setItem(AI_REMEMBER_KEY, '0');
    }
  } catch {
    // storage unavailable; key stays in memory only
  }
}

export function clearAiApiKey(): void {
  try {
    sessionStorage.removeItem(AI_KEY);
    localStorage.removeItem(AI_KEY);
    localStorage.setItem(AI_REMEMBER_KEY, '0');
  } catch {
    // ignore
  }
}

export function isAiApiKeyRemembered(): boolean {
  try {
    return localStorage.getItem(AI_REMEMBER_KEY) === '1';
  } catch {
    return false;
  }
}