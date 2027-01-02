/**
 * Helpers for keeping the original destination through sign-in.
 * Only same-app paths are accepted, so the redirect cannot leave Boardly.
 */

export const PENDING_REDIRECT_KEY = 'boardly_post_login_redirect';

export function sanitizeRedirectPath(value) {
  if (typeof value !== 'string') return '';
  const path = value.trim();
  if (!path || !path.startsWith('/')) return '';
  if (path.startsWith('//') || path.startsWith('/\\')) return '';
  const pathOnly = path.split('?')[0].split('#')[0];
  if (!pathOnly || pathOnly === '/login') return '';
  return path;
}

export function buildLoginRedirect(pathWithSearch) {
  const target = sanitizeRedirectPath(pathWithSearch);
  return target ? `/login?redirect=${encodeURIComponent(target)}` : '/login';
}

export function readRedirectTarget(search, storedValue = '') {
  let fromQuery = '';
  try {
    fromQuery = new URLSearchParams(search || '').get('redirect') || '';
  } catch {
    fromQuery = '';
  }
  return sanitizeRedirectPath(fromQuery) || sanitizeRedirectPath(storedValue);
}

export function savePendingRedirect(pathWithSearch) {
  const target = sanitizeRedirectPath(pathWithSearch);
  if (!target) return '';
  try {
    window.sessionStorage.setItem(PENDING_REDIRECT_KEY, target);
  } catch {
    // Storage may be unavailable; the login query still carries the target.
  }
  return target;
}

export function readStoredRedirect() {
  try {
    return sanitizeRedirectPath(window.sessionStorage.getItem(PENDING_REDIRECT_KEY));
  } catch {
    return '';
  }
}

export function clearStoredRedirect() {
  try {
    window.sessionStorage.removeItem(PENDING_REDIRECT_KEY);
  } catch {
    // Ignore storage errors.
  }
}
