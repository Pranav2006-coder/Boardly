/**
 * Patch-based undo/redo history for the whiteboard canvas.
 *
 * Each history entry stores only the elements that changed:
 *   patches: [{ id, before, after }]   (null means "element does not exist")
 *
 * Undo applies the "before" side of each patch; redo applies the "after" side.
 * This keeps history small and lets undo touch only the elements the local
 * user changed, so unrelated collaborator changes are not overwritten.
 */

export const HISTORY_LIMIT = 100;

/** Special patch id used to store board background changes in history entries. */
export const BACKGROUND_PATCH_ID = '__board_background__';

export function cloneElement(el) {
  if (el == null) return el;
  return JSON.parse(JSON.stringify(el));
}

export function sameValue(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function createPatch(id, before, after) {
  if (!id) return null;
  if (sameValue(before, after)) return null;
  return {
    id: String(id),
    before: before ? cloneElement(before) : null,
    after: after ? cloneElement(after) : null,
  };
}

/**
 * Build patches that transform fromElements into toElements for the given ids.
 * If ids are omitted, every element id in either list is compared.
 */
export function diffPatches(fromElements, toElements, ids) {
  const fromMap = new Map((fromElements || []).filter(Boolean).map((e) => [String(e.id), e]));
  const toMap = new Map((toElements || []).filter(Boolean).map((e) => [String(e.id), e]));
  const allIds = ids
    ? ids.map(String)
    : Array.from(new Set([...fromMap.keys(), ...toMap.keys()]));
  const patches = [];
  for (const id of allIds) {
    const patch = createPatch(id, fromMap.get(id), toMap.get(id));
    if (patch) patches.push(patch);
  }
  return patches;
}

/** Create a history patch for a background change (before/after are background objects). */
export function createBackgroundPatch(before, after) {
  return createPatch(BACKGROUND_PATCH_ID, before, after);
}

export function isBackgroundPatch(patch) {
  return Boolean(patch && patch.id === BACKGROUND_PATCH_ID);
}

/** Split an entry's patches into background and element patches. */
export function splitHistoryPatches(patches) {
  const list = Array.isArray(patches) ? patches : [];
  return {
    background: list.find(isBackgroundPatch) || null,
    elements: list.filter((p) => !isBackgroundPatch(p)),
  };
}

/** Patches for replacing a whole canvas (for example applying a template). */
export function replacementPatches(beforeElements, afterElements) {
  return diffPatches(beforeElements, afterElements);
}

export function makeEntry(label, patches) {
  const clean = (patches || []).filter(
    (p) => p && p.id && !sameValue(p.before ?? null, p.after ?? null)
  );
  if (!clean.length) return null;
  return {
    id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    label: label || 'Canvas change',
    timestamp: Date.now(),
    patches: clean.map((p) => ({
      id: String(p.id),
      before: cloneElement(p.before),
      after: cloneElement(p.after),
    })),
  };
}

/** Add an entry to the undo stack and clear redo (a new action after Undo). */
export function recordEntry(undoStack, redoStack, entry, limit = HISTORY_LIMIT) {
  if (!entry) return { undoStack, redoStack };
  const nextUndo = [...undoStack, entry];
  while (nextUndo.length > limit) nextUndo.shift();
  return { undoStack: nextUndo, redoStack: [] };
}

/** Apply one side ("before" or "after") of every patch to an element list. */
export function applyPatches(elements, patches, side) {
  if (!Array.isArray(patches) || !patches.length) {
    return Array.isArray(elements) ? elements.slice() : [];
  }
  const next = Array.isArray(elements) ? elements.slice() : [];
  for (const patch of patches) {
    // Background changes are stored in the same entry but not on the element list.
    if (isBackgroundPatch(patch)) continue;
    const value = patch[side];
    const idx = next.findIndex((el) => String(el.id) === String(patch.id));
    if (value == null) {
      if (idx >= 0) next.splice(idx, 1);
    } else if (idx >= 0) {
      next[idx] = cloneElement(value);
    } else {
      next.push(cloneElement(value));
    }
  }
  return next;
}

/** Pop the latest entry from the undo stack and move it to the redo stack. */
export function stepUndo(undoStack, redoStack) {
  if (!undoStack.length) return null;
  const entry = undoStack[undoStack.length - 1];
  return {
    entry,
    undoStack: undoStack.slice(0, -1),
    redoStack: [...redoStack, entry],
  };
}

/** Pop the latest entry from the redo stack and move it back to undo. */
export function stepRedo(undoStack, redoStack) {
  if (!redoStack.length) return null;
  const entry = redoStack[redoStack.length - 1];
  return {
    entry,
    undoStack: [...undoStack, entry],
    redoStack: redoStack.slice(0, -1),
  };
}

/**
 * Restore the canvas state right after undoStack[index].
 * Entries after that index are moved to the redo stack (newest redo on top).
 */
export function jumpToEntry(undoStack, redoStack, index) {
  if (!Number.isInteger(index) || index < 0 || index >= undoStack.length) return null;
  const entriesUndone = undoStack.slice(index + 1); // oldest -> newest
  return {
    entriesUndone,
    undoStack: undoStack.slice(0, index + 1),
    redoStack: [...redoStack, ...entriesUndone.slice().reverse()],
  };
}

/**
 * Clean a history stack loaded from storage. Bad entries are dropped.
 */
export function sanitizeHistoryStack(stack, limit = HISTORY_LIMIT) {
  if (!Array.isArray(stack)) return [];
  const result = [];
  for (const entry of stack) {
    if (!entry || typeof entry !== 'object') continue;
    if (!Array.isArray(entry.patches)) continue;
    const patches = entry.patches
      .filter((p) => p && p.id && !sameValue(p.before ?? null, p.after ?? null))
      .map((p) => ({
        id: String(p.id),
        before: cloneElement(p.before ?? null),
        after: cloneElement(p.after ?? null),
      }));
    if (!patches.length) continue;
    const timestamp = Number(entry.timestamp);
    result.push({
      id: String(entry.id || `h-${timestamp || Date.now()}-${result.length}`),
      label: String(entry.label || 'Canvas change'),
      timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now(),
      patches,
    });
  }
  return result.slice(-limit);
}

/**
 * Merge history loaded from the server with any local actions that happened
 * before loading finished. Local actions are newer, so they clear Redo.
 */
export function mergeRestoredHistory(localStacks, remoteStacks, limit = HISTORY_LIMIT) {
  const localUndo = Array.isArray(localStacks?.undo) ? localStacks.undo : [];
  const localRedo = Array.isArray(localStacks?.redo) ? localStacks.redo : [];
  const remoteUndo = sanitizeHistoryStack(remoteStacks?.undo, limit);
  const remoteRedo = sanitizeHistoryStack(remoteStacks?.redo, limit);
  const hasLocal = localUndo.length > 0 || localRedo.length > 0;
  if (!hasLocal) {
    return {
      undo: remoteUndo.slice(-limit),
      redo: remoteRedo.slice(-limit),
    };
  }
  return {
    undo: [...remoteUndo, ...localUndo].slice(-limit),
    redo: localUndo.length ? [] : localRedo.slice(-limit),
  };
}

export function elementTypeLabel(el) {
  switch (el?.type) {
    case 'sticky':
      return 'sticky note';
    case 'stroke':
    case 'curve':
      return 'stroke';
    case 'text':
      return 'text';
    case 'circle':
      return 'circle';
    case 'rect':
    case 'rectangle':
      return 'shape';
    case 'system-node':
      return 'architecture card';
    case 'line':
    case 'arrow':
      return 'connector';
    default:
      return 'element';
  }
}

/** True when the keyboard event target is a text field or editable element. */
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (typeof target.closest === 'function') {
    if (
      target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]'
      )
    ) {
      return true;
    }
  }
  return false;
}

/** Returns 'undo', 'redo' or null for a keyboard event. */
export function resolveHistoryShortcut(event) {
  if (!event || isEditableTarget(event.target)) return null;
  const key = String(event.key || '').toLowerCase();
  const mod = event.ctrlKey || event.metaKey;
  if (!mod || event.altKey) return null;
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
  return null;
}
