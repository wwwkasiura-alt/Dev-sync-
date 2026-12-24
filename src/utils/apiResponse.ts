export async function readJsonResponse(res: Response): Promise<any> {
  const raw = await res.text();
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function jsonFallbackError(status: number): string {
  if (status === 401) return 'Session expired. Retrying automatically — if it keeps failing, reload the page.';
  if (status === 429) return 'Too many requests. Please wait a few seconds and try again.';
  if (status >= 500) return 'Server is restarting or busy. Please retry in a few seconds.';
  return 'Server returned an unreadable response. Reload the page and try again.';
}
