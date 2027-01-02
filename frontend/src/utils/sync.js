/**
 * Shared sync/reconnection helpers. Used by the socket service and workspace,
 * and by unit tests without a browser.
 */
import { removeElementById, upsertBoardElement } from './elements.js';

export const ACK_TIMEOUT_MS = 5000;
export const MAX_ACK_RETRIES = 2;

export const SOCKET_RECONNECT_OPTIONS = Object.freeze({
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
  randomizationFactor: 0.5,
  timeout: 10000,
  transports: ['websocket', 'polling'],
});

export function isRetryableSyncResult(result) {
  if (!result) return true;
  const error = result.error;
  return (
    error === 'timeout' ||
    error === 'server_error' ||
    error === 'socket_error' ||
    result.success === false
  ) && error !== 'permission_denied' && error !== 'invalid_payload';
}

/**
 * Apply the local optimistic effect of one queued socket operation to an
 * element list. Used after reconnect hydration so the newest server state is
 * kept and only pending local operations are laid on top.
 */
export function applyPendingOperation(elements, entry) {
  const list = Array.isArray(elements) ? elements : [];
  if (!entry || entry.handled) return list;
  const event = entry.event;
  const payload = entry.payload || {};
  if (event === 'element_created' || event === 'element_updated') {
    const element = payload.element;
    return element && typeof element === 'object' ? upsertBoardElement(list, element) : list;
  }
  if (event === 'element_deleted') {
    return removeElementById(list, payload.elementId);
  }
  if (event === 'clear_board') {
    return [];
  }
  return list;
}

export function applyPendingOperations(elements, pendingEntries) {
  let next = Array.isArray(elements) ? elements.slice() : [];
  if (!pendingEntries) return next;
  const entries = pendingEntries instanceof Map ? pendingEntries.values() : pendingEntries;
  for (const entry of entries) {
    if (entry && !entry.handled) {
      next = applyPendingOperation(next, entry);
    }
  }
  return next;
}

export function connectionStatusLabel(status) {
  switch (status) {
    case 'connected':
      return 'Live sync';
    case 'reconnecting':
      return 'Reconnecting';
    case 'offline':
      return 'Offline';
    default:
      return 'Connecting';
  }
}
