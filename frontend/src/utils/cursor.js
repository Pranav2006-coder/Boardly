/**
 * Cursor throttling, stale-cursor cleanup and lightweight entry helpers.
 * These functions have no React dependency so they can be unit tested.
 */

export const CURSOR_THROTTLE_MS = 40;
export const CURSOR_STALE_MS = 30000;
export const DRAFT_STALE_MS = 15000;

export function samePosition(a, b) {
  return Boolean(a && b && a.x === b.x && a.y === b.y);
}

/**
 * Throttle outgoing cursor positions. The first move is sent at once, rapid
 * moves are collapsed, and the newest position is always delivered by a
 * trailing send or flush(). Unchanged positions are skipped.
 */
export function createCursorThrottle({
  intervalMs = CURSOR_THROTTLE_MS,
  send,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (typeof send !== 'function') {
    throw new TypeError('createCursorThrottle needs a send function');
  }

  let disposed = false;
  let lastSent = null;
  let lastSentAt = -Infinity;
  let pending = null;
  let timer = null;

  const emit = (position) => {
    lastSent = { x: position.x, y: position.y };
    lastSentAt = now();
    setSyncErrorSafe(() => send({ ...position }));
  };

  const flushPending = () => {
    timer = null;
    if (disposed || !pending) return;
    const position = pending;
    pending = null;
    emit(position);
  };

  return {
    push(position) {
      if (
        disposed ||
        !position ||
        !Number.isFinite(Number(position.x)) ||
        !Number.isFinite(Number(position.y))
      ) {
        return false;
      }
      const next = { x: Number(position.x), y: Number(position.y) };
      if (samePosition(lastSent, next)) {
        // The latest position is already delivered. Drop an older queued point.
        pending = null;
        if (timer) {
          clearTimer(timer);
          timer = null;
        }
        return false;
      }

      pending = next;
      const elapsed = now() - lastSentAt;
      if (elapsed >= intervalMs) {
        if (timer) {
          clearTimer(timer);
          timer = null;
        }
        const toSend = pending;
        pending = null;
        emit(toSend);
        return true;
      }
      if (!timer) {
        timer = setTimer(flushPending, Math.max(1, intervalMs - elapsed));
      }
      return false;
    },

    flush() {
      if (disposed) return false;
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
      if (!pending) return false;
      flushPending();
      return true;
    },

    cancel() {
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
      pending = null;
    },

    reset() {
      if (disposed) return;
      this.cancel();
      lastSent = null;
      lastSentAt = -Infinity;
    },

    dispose() {
      disposed = true;
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
      pending = null;
      lastSent = null;
    },

    isPending() {
      return pending !== null || timer !== null;
    },
  };
}

// A send callback from a socket must not break the throttle if it throws.
function setSyncErrorSafe(fn) {
  try {
    fn();
  } catch {
    // The next position can still be sent.
  }
}

export function mergeRemoteCursor(cursors, update) {
  if (!update || typeof update.socketId !== 'string' || !update.socketId) return cursors;
  const x = Number(update.x);
  const y = Number(update.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return cursors;
  const userName = update.userName || 'Collaborator';
  const avatarColor = update.avatarColor || '#7F1D3F';
  const previous = cursors?.[update.socketId];
  if (
    previous &&
    previous.x === x &&
    previous.y === y &&
    previous.userName === userName &&
    previous.avatarColor === avatarColor
  ) {
    return cursors;
  }
  return {
    ...(cursors || {}),
    [update.socketId]: { userName, avatarColor, x, y },
  };
}

export function removeRemoteCursor(cursors, socketId) {
  if (!cursors || !socketId || !Object.prototype.hasOwnProperty.call(cursors, socketId)) {
    return cursors;
  }
  const next = { ...cursors };
  delete next[socketId];
  return next;
}

export function filterEntriesByKeys(entries, keys) {
  if (!entries || !keys) return entries;
  const keep = keys instanceof Set ? keys : new Set(keys);
  let changed = false;
  const next = {};
  for (const [id, value] of Object.entries(entries)) {
    if (keep.has(id)) {
      next[id] = value;
    } else {
      changed = true;
    }
  }
  return changed ? next : entries;
}

export function pruneStaleEntries(entries, lastSeenById, now, ttlMs) {
  if (!entries) return entries;
  let changed = false;
  const next = {};
  for (const [id, value] of Object.entries(entries)) {
    const seen = lastSeenById?.get ? lastSeenById.get(id) : lastSeenById?.[id];
    if (typeof seen === 'number' && now - seen <= ttlMs) {
      next[id] = value;
    } else {
      changed = true;
    }
  }
  return changed ? next : entries;
}
