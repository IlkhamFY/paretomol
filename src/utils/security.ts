const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const NUMERIC_LITERAL_RE = /^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/;

/** Validate an endpoint URL: HTTPS anywhere, HTTP on loopback only, no credentials. */
export function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const isHttps = url.protocol === 'https:';
  const isLoopbackHttp = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  if (!isHttps && !isLoopbackHttp) return null;
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

/** True when the URL targets localhost or a loopback IP address. */
export function isLoopbackUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return LOOPBACK_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}

/** Prevent spreadsheet formula injection while keeping numeric literals intact. */
export function sanitizeSpreadsheetCell(s: string): string {
  if (!s) return s;
  const first = s[0];
  if (first !== '=' && first !== '+' && first !== '-' && first !== '@' && first !== '\t' && first !== '\r') {
    return s;
  }
  if (NUMERIC_LITERAL_RE.test(s.trim())) return s;
  return `'${s}`;
}
