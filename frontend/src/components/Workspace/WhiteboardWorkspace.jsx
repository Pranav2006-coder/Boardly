import { useState, useRef, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { getSocket, connectSocket } from '../../services/socket';
import SettingsDropdown from '../Modals/SettingsDropdown';
import ShareModal from '../Modals/ShareModal';
import { Button, AvatarGroup } from '../common';
import CanvasToolbar from './CanvasToolbar';
import ColorPicker from './ColorPicker';
import RemoteCursor from './RemoteCursor';
import StickyNote from './StickyNote';
import HistoryPanel from './HistoryPanel';
import BackgroundPanel from './BackgroundPanel';
import SaveTemplateModal from '../Templates/SaveTemplateModal';
import { BoardProvider, useBoard } from '../../context/BoardContext';
import { boardApi } from '../../services/api';
import {
  applyElementPatchPayload,
  findElementAtPoint,
  isValidSyncedElement,
  makeElementId,
  normalizeBoardElements,
  normalizeDraftStroke,
  pointsToPath,
  removeElementById,
  upsertBoardElement,
} from '../../utils/elements';
import {
  getPointerPressure,
  isMiddleButtonPointer,
  isPrimaryPointer,
  isPrimaryPointerButton,
  pressureWidth,
  toCanvasPoint,
} from '../../utils/pointer';
import {
  CURSOR_STALE_MS,
  DRAFT_STALE_MS,
  createCursorThrottle,
  filterEntriesByKeys,
  mergeRemoteCursor,
  pruneStaleEntries,
  removeRemoteCursor,
} from '../../utils/cursor';
import {
  ACK_TIMEOUT_MS,
  MAX_ACK_RETRIES,
  applyPendingOperations,
  connectionStatusLabel,
  isRetryableSyncResult,
} from '../../utils/sync';
import {
  HISTORY_LIMIT,
  applyPatches,
  createBackgroundPatch,
  diffPatches,
  elementTypeLabel,
  isEditableTarget,
  jumpToEntry,
  makeEntry,
  mergeRestoredHistory,
  recordEntry,
  replacementPatches,
  resolveHistoryShortcut,
  splitHistoryPatches,
  stepRedo,
  stepUndo,
} from '../../utils/history';
import {
  backgroundFromBoard,
  drawBoardToCanvas,
  normalizeBackground,
  patternColorFor,
  sameBackground,
  toBoardBackgroundPayload,
} from '../../utils/background';

function renderStrokePath(elem, key, opacity = 1) {
  if (!elem || !elem.type) return null;
  let d = '';
  if (elem.type === 'stroke') {
    if (!elem.points || elem.points.length <= 1) return null;
    d = elem.points.reduce(
      (acc, pt, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`,
      ''
    );
  } else if (elem.data?.path) {
    d = elem.data.path;
  } else if (Array.isArray(elem.points) && elem.points.length > 1) {
    d = pointsToPath(elem.points);
  } else {
    return null;
  }

  const isStroke = elem.type === 'stroke';
  const stroke = isStroke
    ? elem.color || '#7F1D3F'
    : elem.data?.stroke || elem.stroke || elem.color || '#7F1D3F';
  const baseWidth = isStroke
    ? elem.width || 3
    : elem.data?.strokeWidth || elem.strokeWidth || elem.width || 3;
  const dashed = elem.data?.dashed ?? elem.dashed;
  const hasArrow = elem.data?.hasArrow ?? elem.type === 'arrow';
  const commonProps = {
    fill: 'none',
    stroke,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    strokeDasharray: dashed ? '6 6' : undefined,
    markerEnd: hasArrow ? 'url(#arrow-burgundy)' : undefined,
    opacity: opacity !== 1 ? opacity : undefined,
  };
  const hasPressure =
    isStroke && elem.points.some((pt) => Number.isFinite(pt?.pressure));

  if (hasPressure) {
    return (
      <g key={key}>
        {elem.points.slice(1).map((pt, i) => {
          const prev = elem.points[i];
          const pressure = ((prev?.pressure ?? 0.5) + (pt?.pressure ?? 0.5)) / 2;
          return (
            <path
              key={`${key}-seg-${i}`}
              d={`M ${prev.x} ${prev.y} L ${pt.x} ${pt.y}`}
              strokeWidth={pressureWidth(baseWidth, pressure)}
              {...commonProps}
            />
          );
        })}
      </g>
    );
  }

  return <path key={key} d={d} strokeWidth={baseWidth} {...commonProps} />;
}

export default function WhiteboardWorkspace(props) {
  return (
    <BoardProvider board={props.board}>
      <WhiteboardWorkspaceInner {...props} />
    </BoardProvider>
  );
}

function WhiteboardWorkspaceInner({
  board,
  onBackToDashboard,
  onUpdateBoard,
  onAddCollaborator,
  onOpenTemplates,
}) {
  const { user } = useAuth();
  const currentBoardId = board.id || board._id;
  const [boardTitle, setBoardTitle] = useState(board.title || 'Untitled Whiteboard');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const {
    isViewOnly,
    setIsViewOnly,
    isViewer,
    applyBoardRole,
    activeTool,
    setActiveTool,
    activeColor,
    setActiveColor,
    strokeWidth,
    setStrokeWidth,
    isDashed,
    setIsDashed,
    elements,
    setElements,
    selectedId,
    setSelectedId,
  } = useBoard();
  const [shareOpen, setShareOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateToast, setTemplateToast] = useState(false);

  // Canvas Viewport State (Panning & Zooming)
  // Start below the fixed header and the top-left HUD so template titles are visible.
  const [pan, setPan] = useState({ x: 0, y: 112 });
  const [zoom, setZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);

  // Background State (persisted on the board in MongoDB)
  const [background, setBackground] = useState(() => backgroundFromBoard(board));
  const [backgroundPreview, setBackgroundPreview] = useState(null);
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [recentColors, setRecentColors] = useState([]);

  // Canvas Settings State
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [canvasTheme, setCanvasTheme] = useState('light'); // 'light' | 'dark'
  const [showCursors, setShowCursors] = useState(true);
  const [canvasLocked, setCanvasLocked] = useState(false);

  // Elements State
  const [draggingId, setDraggingId] = useState(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });

  // Current drawing path for Pen tool
  const [currentPath, setCurrentPath] = useState(null);

  // Real-Time Collaborators & Cursors
  const [collaborators, setCollaborators] = useState(board.collaborators || []);
  const [remoteCursors, setRemoteCursors] = useState({});
  const [remoteDrafts, setRemoteDrafts] = useState({});
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [syncError, setSyncError] = useState('');

  const containerRef = useRef(null);
  const elementsRef = useRef(elements);
  const historyRef = useRef({ undo: [], redo: [] });
  const historyBusyRef = useRef(false);
  const boardIdRef = useRef(currentBoardId);
  const historyLoadedRef = useRef(false);
  const historySaveStateRef = useRef({ saving: false, pending: false, dirty: false });
  const historyRetryTimerRef = useRef(null);
  const persistHistoryRef = useRef(null);
  const loadHistoryRef = useRef(null);
  const retryHistorySyncRef = useRef(null);
  const dragStartRef = useRef(null);
  const clientIdRef = useRef(`client-${Math.random().toString(36).slice(2)}-${Date.now()}`);
  const backgroundRef = useRef(background);
  const [historyUi, setHistoryUi] = useState({ undo: [], redo: [] });
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [permissionError, setPermissionError] = useState('');
  const pendingOpsRef = useRef(new Map());
  const opCounterRef = useRef(0);
  const eraseHoverRef = useRef(false);
  const currentPathRef = useRef(null);
  const activePointerRef = useRef(null);
  const gesturePanStartRef = useRef({ x: 0, y: 0 });
  const syncBusyRef = useRef(false);
  const cursorSeenRef = useRef(new Map());
  const cursorThrottleRef = useRef(null);
  const draftSeenRef = useRef(new Map());
  const draftSenderRef = useRef({ timer: null, lastSentAt: 0, pending: null });
  const serverEventVersionRef = useRef(0);
  const isViewOnlyRef = useRef(isViewOnly);
  const userRef = useRef(user);
  const canUndo = historyUi.undo.length > 0;
  const canRedo = historyUi.redo.length > 0;
  const connectionLabel = connectionStatusLabel(connectionStatus);

  // Preview (draft) is shown on the canvas but not saved until Apply.
  const renderedBackground = backgroundPreview || background;
  const gridStyle =
    renderedBackground.pattern === 'dots'
      ? 'dots'
      : renderedBackground.pattern === 'plain'
        ? 'blank'
        : 'major';

  useEffect(() => {
    backgroundRef.current = background;
  }, [background]);

  useEffect(() => {
    isViewOnlyRef.current = isViewOnly;
  }, [isViewOnly]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    if (!syncError) return undefined;
    const timer = setTimeout(() => setSyncError(''), 5000);
    return () => clearTimeout(timer);
  }, [syncError]);

  // One throttled socket cursor sender for the workspace lifetime.
  useEffect(() => {
    const throttle = createCursorThrottle({
      intervalMs: 40,
      send: (position) => {
        const socket = getSocket();
        if (socket && socket.connected) {
          socket.emit('cursor_move', {
            boardId: boardIdRef.current,
            x: position.x,
            y: position.y,
          });
        }
      },
    });
    cursorThrottleRef.current = throttle;
    return () => {
      throttle.dispose();
      cursorThrottleRef.current = null;
    };
  }, []);

  // Remove cursors and live drafts whose owner went silent or disconnected.
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setRemoteCursors((prev) =>
        pruneStaleEntries(prev, cursorSeenRef.current, now, CURSOR_STALE_MS)
      );
      setRemoteDrafts((prev) =>
        pruneStaleEntries(prev, draftSeenRef.current, now, DRAFT_STALE_MS)
      );
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  // Keep the ref used by event handlers in sync with React state.
  useEffect(() => {
    elementsRef.current = elements;
  }, [elements]);

  useEffect(() => {
    if (!historyError) return undefined;
    const timer = setTimeout(() => setHistoryError(''), 3500);
    return () => clearTimeout(timer);
  }, [historyError]);

  useEffect(() => {
    if (!permissionError) return undefined;
    const timer = setTimeout(() => setPermissionError(''), 3500);
    return () => clearTimeout(timer);
  }, [permissionError]);

  const commitElements = useCallback(
    (next) => {
      const list = Array.isArray(next) ? next : [];
      elementsRef.current = list;
      setElements(list);
    },
    [setElements]
  );

  const syncHistoryUi = useCallback(() => {
    setHistoryUi({
      undo: historyRef.current.undo.slice(),
      redo: historyRef.current.redo.slice(),
    });
  }, []);

  // Retry a failed history load or save after a short delay.
  const scheduleHistorySync = useCallback(() => {
    if (historyRetryTimerRef.current) return;
    historyRetryTimerRef.current = setTimeout(() => {
      historyRetryTimerRef.current = null;
      retryHistorySyncRef.current?.();
    }, 4000);
  }, []);

  // Save the full local stacks for this board and user. Saves run one at a
  // time. If a change happens during a save, the newest stacks are sent next.
  const persistHistory = useCallback(async () => {
    const state = historySaveStateRef.current;
    if (!historyLoadedRef.current) return;
    if (state.saving) {
      state.pending = true;
      return;
    }
    state.saving = true;
    const boardIdAtStart = currentBoardId;
    try {
      do {
        state.pending = false;
        const snapshot = {
          undo: historyRef.current.undo.slice(),
          redo: historyRef.current.redo.slice(),
        };
        await boardApi.saveBoardHistory(boardIdAtStart, snapshot);
        if (boardIdRef.current !== boardIdAtStart) return;
        state.dirty = state.pending;
      } while (state.pending);
    } catch {
      if (boardIdRef.current === boardIdAtStart) {
        state.dirty = true;
        setHistoryError('History could not be saved. It will retry automatically.');
      }
    } finally {
      state.saving = false;
      if (
        boardIdRef.current === boardIdAtStart &&
        state.dirty &&
        !state.saving
      ) {
        scheduleHistorySync();
      }
    }
  }, [currentBoardId, scheduleHistorySync]);

  // Load this user's saved stacks for the board and merge local changes.
  const loadHistoryForBoard = useCallback(
    async (boardId) => {
      try {
        const remote = await boardApi.getBoardHistory(boardId);
        if (boardIdRef.current !== boardId) return;
        historyRef.current = mergeRestoredHistory(
          historyRef.current,
          remote,
          HISTORY_LIMIT
        );
        syncHistoryUi();
        historyLoadedRef.current = true;
        if (historySaveStateRef.current.dirty) persistHistoryRef.current?.();
      } catch {
        if (boardIdRef.current !== boardId) return;
        setHistoryError('History could not be loaded. It will retry automatically.');
        scheduleHistorySync();
      }
    },
    [syncHistoryUi, scheduleHistorySync]
  );

  useEffect(() => {
    persistHistoryRef.current = persistHistory;
    loadHistoryRef.current = loadHistoryForBoard;
    retryHistorySyncRef.current = () => {
      const boardId = boardIdRef.current;
      if (!boardId) return;
      if (!historyLoadedRef.current) loadHistoryForBoard(boardId);
      else if (historySaveStateRef.current.dirty) persistHistory();
    };
  }, [persistHistory, loadHistoryForBoard]);

  const queueHistorySave = useCallback(() => {
    historySaveStateRef.current.dirty = true;
    if (!historyLoadedRef.current) return;
    persistHistoryRef.current?.();
  }, []);

  const clearHistory = useCallback(
    ({ persist = true } = {}) => {
      historyRef.current = { undo: [], redo: [] };
      syncHistoryUi();
      if (persist) queueHistorySave();
    },
    [syncHistoryUi, queueHistorySave]
  );

  const recordAction = useCallback(
    (label, patches) => {
      const entry = makeEntry(label, patches);
      if (!entry) return null;
      const next = recordEntry(
        historyRef.current.undo,
        historyRef.current.redo,
        entry,
        HISTORY_LIMIT
      );
      historyRef.current = { undo: next.undoStack, redo: next.redoStack };
      syncHistoryUi();
      queueHistorySave();
      return entry;
    },
    [syncHistoryUi, queueHistorySave]
  );

  // History handoff from the Templates page: the editor remounts after a
  // template is applied, so a pending "Apply template" entry is seeded once.
  // The entry is saved to MongoDB right after it is seeded.
  const seedPendingTemplateHistory = useCallback(
    (loadedElements) => {
      if (typeof window === 'undefined' || !window.sessionStorage) return;
      const key = `boardly_pending_history_${currentBoardId}`;
      try {
        const raw = window.sessionStorage.getItem(key);
        if (!raw) return;
        window.sessionStorage.removeItem(key);
        const pending = JSON.parse(raw);
        if (!pending || String(pending.boardId) !== String(currentBoardId)) return;
        const before = normalizeBoardElements(pending.before || []);
        const after = normalizeBoardElements(pending.after || loadedElements || []);
        const entry = makeEntry(
          pending.label || 'Apply template',
          replacementPatches(before, after)
        );
        if (!entry) return;
        const next = recordEntry(
          historyRef.current.undo,
          historyRef.current.redo,
          entry,
          HISTORY_LIMIT
        );
        historyRef.current = { undo: next.undoStack, redo: next.redoStack };
        syncHistoryUi();
        queueHistorySave();
      } catch {
        // Ignore a malformed pending history entry.
      }
    },
    [currentBoardId, syncHistoryUi, queueHistorySave]
  );

  const persistPatches = useCallback(
    async (patches, side) => {
      const upserts = [];
      const deletes = [];
      patches.forEach((patch) => {
        const value = patch[side];
        if (value) upserts.push({ ...value, id: patch.id });
        else deletes.push(patch.id);
      });
      await boardApi.applyElementChanges(currentBoardId, {
        upserts,
        deletes,
        sourceClientId: clientIdRef.current,
      });
    },
    [currentBoardId]
  );

  // Apply a background to the board: one history action + save to MongoDB.
  // Temporary previews call this only on Apply, so they never create entries.
  const setCommittedBackground = useCallback(
    (next) => {
      const normalized = normalizeBackground(next, backgroundRef.current);
      backgroundRef.current = normalized;
      setBackground(normalized);
      setBackgroundPreview(null);
      return normalized;
    },
    []
  );

  const showPermissionError = useCallback((message) => {
    setPermissionError(
      message || 'View-only permissions: this change was not saved.'
    );
  }, []);

  // Revert an optimistic local change when the server rejects it.
  const rollbackOptimistic = useCallback(
    (snapshot, message, { silent = false } = {}) => {
      if (!snapshot) {
        if (!silent) showPermissionError(message);
        return;
      }
      if (snapshot.elements) commitElements(snapshot.elements);
      if (snapshot.history) {
        historyRef.current = snapshot.history;
        syncHistoryUi();
        historySaveStateRef.current.dirty = true;
        persistHistoryRef.current?.();
      }
      if (snapshot.background) setCommittedBackground(snapshot.background);
      if (!silent) showPermissionError(message);
    },
    [commitElements, syncHistoryUi, setCommittedBackground, showPermissionError]
  );

  // Roll back every unconfirmed local change. Used when permissions change or
  // when a queued change cannot be saved after retries.
  const rejectAllPending = useCallback(
    (message) => {
      const entries = Array.from(pendingOpsRef.current.values());
      entries.forEach((entry) => {
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        entry.handled = true;
      });
      pendingOpsRef.current.clear();
      syncBusyRef.current = false;
      if (entries.length) {
        rollbackOptimistic(entries[0].snapshot, message);
      } else {
        showPermissionError(message);
      }
    },
    [rollbackOptimistic, showPermissionError]
  );

  const failPendingSync = useCallback(
    (message) => {
      const entries = Array.from(pendingOpsRef.current.values());
      entries.forEach((entry) => {
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        entry.handled = true;
      });
      pendingOpsRef.current.clear();
      syncBusyRef.current = false;
      if (entries.length) {
        rollbackOptimistic(entries[0].snapshot, '', { silent: true });
      }
      setSyncError(
        message ||
          'Sync failed. The last change was reverted. Check your connection and try again.'
      );
    },
    [rollbackOptimistic]
  );

  // Send pending socket changes one at a time with acknowledgement timeouts.
  // Offline changes wait for reconnection instead of being dropped.
  const pumpSyncQueue = useCallback(() => {
    if (syncBusyRef.current) return;
    const socket = getSocket();
    if (!socket || !socket.connected) {
      const waiting = Array.from(pendingOpsRef.current.values()).find((entry) => !entry.handled);
      if (waiting) setSyncError('Connection lost. Changes are waiting to sync.');
      return;
    }
    const entry = Array.from(pendingOpsRef.current.values()).find((item) => !item.handled);
    if (!entry) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    syncBusyRef.current = true;
    entry.sending = true;
    entry.attempts += 1;
    let settled = false;

    const finish = (result) => {
      if (settled || entry.handled) return;
      settled = true;
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      entry.sending = false;
      syncBusyRef.current = false;

      const success = Boolean(result && result.success !== false && !result.error);
      if (success) {
        entry.handled = true;
        pendingOpsRef.current.delete(entry.opId);
        if (pendingOpsRef.current.size === 0) setSyncError('');
        pumpSyncQueue();
        return;
      }

      const failure = result || {
        success: false,
        error: 'timeout',
        message: 'The server did not confirm the change in time.',
      };

      if (failure.error === 'permission_denied') {
        const message =
          typeof failure.message === 'string'
            ? failure.message
            : 'View-only permissions: this change was not saved.';
        rejectAllPending(message);
        applyBoardRole('viewer');
        return;
      }

      const liveSocket = getSocket();
      if (isRetryableSyncResult(failure) && liveSocket && !liveSocket.connected) {
        // Wait for reconnect without using up retries.
        entry.attempts = Math.max(0, entry.attempts - 1);
        return;
      }
      if (isRetryableSyncResult(failure) && entry.attempts <= MAX_ACK_RETRIES) {
        syncBusyRef.current = true;
        entry.timer = setTimeout(() => {
          entry.timer = null;
          syncBusyRef.current = false;
          if (!entry.handled) pumpSyncQueue();
        }, 300 * entry.attempts);
        return;
      }

      const message =
        typeof failure.message === 'string' && failure.message
          ? failure.message
          : 'Sync failed. The last change was reverted. Check your connection and try again.';
      failPendingSync(message);
    };

    entry.timer = setTimeout(() => {
      finish({
        success: false,
        error: 'timeout',
        message: 'The server did not confirm the change in time.',
      });
    }, ACK_TIMEOUT_MS);

    try {
      socket.emit(entry.event, entry.payload, finish);
    } catch {
      finish({
        success: false,
        error: 'socket_error',
        message: 'Could not send the change to the server.',
      });
    }
  }, [applyBoardRole, failPendingSync, rejectAllPending]);

  const pumpSyncQueueRef = useRef(null);
  useEffect(() => {
    pumpSyncQueueRef.current = pumpSyncQueue;
  }, [pumpSyncQueue]);

  // Queue an optimistic socket change. It is sent now when connected, or kept
  // until reconnect and then laid over the newest server board state.
  const emitWithRollback = useCallback(
    (event, payload, snapshot) => {
      opCounterRef.current += 1;
      const opId = `op-${clientIdRef.current}-${opCounterRef.current}-${Date.now()}`;
      const entry = {
        opId,
        event,
        payload: { ...payload, opId },
        snapshot,
        handled: false,
        sending: false,
        attempts: 0,
        timer: null,
      };
      pendingOpsRef.current.set(opId, entry);
      const socket = getSocket();
      if (!socket || !socket.connected) {
        setSyncError('Connection lost. Changes are waiting to sync.');
      }
      pumpSyncQueue();
    },
    [pumpSyncQueue]
  );

  // Shared delete path for the Delete key and the Eraser tool.
  const deleteElementById = useCallback(
    (idToDelete, labelPrefix = 'Delete') => {
      if (!idToDelete || isViewOnly || canvasLocked) return false;
      const before = elementsRef.current;
      const target = before.find((e) => e.id === idToDelete);
      if (!target) return false;
      const historyBefore = historyRef.current;
      const next = before.filter((e) => e.id !== idToDelete);
      commitElements(next);
      recordAction(
        `${labelPrefix} ${elementTypeLabel(target)}`,
        diffPatches(before, next, [idToDelete])
      );
      emitWithRollback(
        'element_deleted',
        { boardId: currentBoardId, elementId: idToDelete },
        { elements: before, history: historyBefore }
      );
      setSelectedId((prev) => (prev === idToDelete ? null : prev));
      return true;
    },
    [
      isViewOnly,
      canvasLocked,
      commitElements,
      recordAction,
      emitWithRollback,
      currentBoardId,
      setSelectedId,
    ]
  );

  const deleteElementAtPoint = useCallback(
    (x, y) => {
      const target = findElementAtPoint(elementsRef.current, x, y);
      if (!target) return false;
      return deleteElementById(target.id, 'Erase');
    },
    [deleteElementById]
  );

  const persistBackground = useCallback(
    async (next) => {
      await boardApi.updateBoardBackground(currentBoardId, {
        ...toBoardBackgroundPayload(next),
        sourceClientId: clientIdRef.current,
      });
    },
    [currentBoardId]
  );

  const applyBackgroundChange = useCallback(
    async (nextInput) => {
      if (isViewOnly || canvasLocked) return false;
      const current = backgroundRef.current;
      const next = normalizeBackground(nextInput, current);
      if (sameBackground(current, next)) return false;

      const colorChanged = current.color !== next.color;
      const patternChanged = current.pattern !== next.pattern;
      const label =
        colorChanged && patternChanged
          ? 'Change background'
          : patternChanged
            ? 'Change background pattern'
            : 'Change background colour';

      const previousStacks = historyRef.current;
      setCommittedBackground(next);
      setRecentColors((prev) => [next.color, ...prev.filter((c) => c !== next.color)].slice(0, 8));
      recordAction(label, [createBackgroundPatch(current, next)]);

      try {
        await persistBackground(next);
        return true;
      } catch {
        setCommittedBackground(current);
        historyRef.current = previousStacks;
        syncHistoryUi();
        queueHistorySave();
        setHistoryError('Background could not be saved. Please try again.');
        return false;
      }
    },
    [
      isViewOnly,
      canvasLocked,
      setCommittedBackground,
      recordAction,
      persistBackground,
      syncHistoryUi,
      queueHistorySave,
    ]
  );

  const handleUndo = useCallback(async () => {
    if (isViewOnly || canvasLocked || historyBusyRef.current) return;
    const step = stepUndo(historyRef.current.undo, historyRef.current.redo);
    if (!step) return;
    const { entry } = step;
    const current = elementsRef.current;
    const next = applyPatches(current, entry.patches, 'before');
    const { background: bgPatch, elements: elementPatches } = splitHistoryPatches(entry.patches);
    const patches = diffPatches(current, next, elementPatches.map((p) => p.id));
    const currentBg = backgroundRef.current;
    const nextBg = bgPatch ? normalizeBackground(bgPatch.before, currentBg) : currentBg;
    const bgChanged = Boolean(bgPatch) && !sameBackground(currentBg, nextBg);

    const previousStacks = historyRef.current;
    historyBusyRef.current = true;
    setHistoryBusy(true);
    commitElements(next);
    if (bgChanged) setCommittedBackground(nextBg);
    setSelectedId((id) => (id && next.some((e) => e.id === id) ? id : null));
    historyRef.current = { undo: step.undoStack, redo: step.redoStack };
    syncHistoryUi();

    if (!patches.length && !bgChanged) {
      queueHistorySave();
      historyBusyRef.current = false;
      setHistoryBusy(false);
      return;
    }

    try {
      if (patches.length) await persistPatches(patches, 'after');
      if (bgChanged) await persistBackground(nextBg);
      queueHistorySave();
    } catch {
      // Restore the canvas, background and stacks if saving failed.
      commitElements(current);
      if (bgChanged) setCommittedBackground(currentBg);
      historyRef.current = previousStacks;
      syncHistoryUi();
      setHistoryError('Undo could not be saved. Please try again.');
    } finally {
      historyBusyRef.current = false;
      setHistoryBusy(false);
    }
  }, [
    isViewOnly,
    canvasLocked,
    commitElements,
    setCommittedBackground,
    syncHistoryUi,
    persistPatches,
    persistBackground,
    queueHistorySave,
    setSelectedId,
  ]);

  const handleRedo = useCallback(async () => {
    if (isViewOnly || canvasLocked || historyBusyRef.current) return;
    const step = stepRedo(historyRef.current.undo, historyRef.current.redo);
    if (!step) return;
    const { entry } = step;
    const current = elementsRef.current;
    const next = applyPatches(current, entry.patches, 'after');
    const { background: bgPatch, elements: elementPatches } = splitHistoryPatches(entry.patches);
    const patches = diffPatches(current, next, elementPatches.map((p) => p.id));
    const currentBg = backgroundRef.current;
    const nextBg = bgPatch ? normalizeBackground(bgPatch.after, currentBg) : currentBg;
    const bgChanged = Boolean(bgPatch) && !sameBackground(currentBg, nextBg);

    const previousStacks = historyRef.current;
    historyBusyRef.current = true;
    setHistoryBusy(true);
    commitElements(next);
    if (bgChanged) setCommittedBackground(nextBg);
    setSelectedId((id) => (id && next.some((el) => el.id === id) ? id : null));
    historyRef.current = { undo: step.undoStack, redo: step.redoStack };
    syncHistoryUi();

    if (!patches.length && !bgChanged) {
      queueHistorySave();
      historyBusyRef.current = false;
      setHistoryBusy(false);
      return;
    }

    try {
      if (patches.length) await persistPatches(patches, 'after');
      if (bgChanged) await persistBackground(nextBg);
      queueHistorySave();
    } catch {
      commitElements(current);
      if (bgChanged) setCommittedBackground(currentBg);
      historyRef.current = previousStacks;
      syncHistoryUi();
      setHistoryError('Redo could not be saved. Please try again.');
    } finally {
      historyBusyRef.current = false;
      setHistoryBusy(false);
    }
  }, [
    isViewOnly,
    canvasLocked,
    commitElements,
    setCommittedBackground,
    syncHistoryUi,
    persistPatches,
    persistBackground,
    queueHistorySave,
    setSelectedId,
  ]);

  const handleJumpTo = useCallback(
    async (index) => {
      if (isViewOnly || canvasLocked || historyBusyRef.current) return;
      const result = jumpToEntry(historyRef.current.undo, historyRef.current.redo, index);
      if (!result) return;
      const current = elementsRef.current;
      const currentBg = backgroundRef.current;
      let targetBg = currentBg;
      let hasBackgroundUndo = false;
      const affectedIds = new Set();
      let next = current;
      for (let i = result.entriesUndone.length - 1; i >= 0; i -= 1) {
        const undone = result.entriesUndone[i];
        const split = splitHistoryPatches(undone.patches);
        split.elements.forEach((p) => affectedIds.add(p.id));
        next = applyPatches(next, undone.patches, 'before');
        if (split.background) {
          targetBg = normalizeBackground(split.background.before, targetBg);
          hasBackgroundUndo = true;
        }
      }
      const patches = diffPatches(current, next, Array.from(affectedIds));
      const nextBg = normalizeBackground(targetBg, currentBg);
      const bgChanged = hasBackgroundUndo && !sameBackground(currentBg, nextBg);

      const previousStacks = historyRef.current;
      historyBusyRef.current = true;
      setHistoryBusy(true);
      commitElements(next);
      if (bgChanged) setCommittedBackground(nextBg);
      setSelectedId((id) => (id && next.some((e) => e.id === id) ? id : null));
      historyRef.current = { undo: result.undoStack, redo: result.redoStack };
      syncHistoryUi();

      if (!patches.length && !bgChanged) {
        queueHistorySave();
        historyBusyRef.current = false;
        setHistoryBusy(false);
        return;
      }

      try {
        if (patches.length) await persistPatches(patches, 'after');
        if (bgChanged) await persistBackground(nextBg);
        queueHistorySave();
      } catch {
        commitElements(current);
        if (bgChanged) setCommittedBackground(currentBg);
        historyRef.current = previousStacks;
        syncHistoryUi();
        setHistoryError('History restore could not be saved. Please try again.');
      } finally {
        historyBusyRef.current = false;
        setHistoryBusy(false);
      }
    },
    [
      isViewOnly,
      canvasLocked,
      commitElements,
      setCommittedBackground,
      syncHistoryUi,
      persistPatches,
      persistBackground,
      queueHistorySave,
      setSelectedId,
    ]
  );

  const capturePointer = useCallback((pointerId) => {
    try {
      if (containerRef.current?.setPointerCapture && pointerId !== undefined) {
        containerRef.current.setPointerCapture(pointerId);
      }
    } catch {
      // Pointer capture can fail after the pointer ended; drawing still works.
    }
  }, []);

  const beginDrag = useCallback(
    (e, elem) => {
      if (activeTool !== 'select' || isViewOnly || canvasLocked) return;
      if (!isPrimaryPointer(e) || !isPrimaryPointerButton(e)) return;
      if (activePointerRef.current) return;
      e.stopPropagation();
      e.preventDefault?.();
      activePointerRef.current = {
        pointerId: e.pointerId,
        mode: 'drag',
        pointerType: e.pointerType || 'mouse',
      };
      capturePointer(e.pointerId);
      setSelectedId(elem.id);
      setDraggingId(elem.id);
      const rect = containerRef.current.getBoundingClientRect();
      const point = toCanvasPoint(e, rect, pan, zoom);
      setDragOffset({ x: point.x - elem.x, y: point.y - elem.y });
      dragStartRef.current = {
        id: elem.id,
        before: JSON.parse(JSON.stringify(elem)),
        beforeElements: elementsRef.current,
      };
    },
    [activeTool, isViewOnly, canvasLocked, pan, zoom, setSelectedId, capturePointer]
  );


  // Socket.IO Connection & Events. Listeners are registered once per board
  // effect and named, so reconnect never adds duplicate listeners.
  useEffect(() => {
    const socket = getSocket();
    boardIdRef.current = currentBoardId;

    const joinBoard = () => {
      if (!currentBoardId) return;
      socket.emit(
        'join_board',
        {
          boardId: currentBoardId,
          role: isViewOnlyRef.current ? 'viewer' : 'editor',
          userName: userRef.current?.name,
          avatarColor: userRef.current?.avatarColor || '#7F1D3F',
        },
        (res) => {
          if (!res || res.success === false) {
            setSyncError(
              res?.message || 'Could not sync with the board. Please check your connection.'
            );
            return;
          }
          if (res.userRole) applyBoardRole(res.userRole);
          const rawElements = Array.isArray(res.elements)
            ? res.elements
            : Array.isArray(res.board?.elements)
              ? res.board.elements
              : null;
          if (rawElements) {
            const normalized = normalizeBoardElements(rawElements).filter(isValidSyncedElement);
            const merged = pendingOpsRef.current.size
              ? applyPendingOperations(normalized, pendingOpsRef.current.values())
              : normalized;
            commitElements(merged);
            seedPendingTemplateHistory(normalized);
          }
          if (Array.isArray(res.activeUsers)) {
            setCollaborators(res.activeUsers);
            const activeIds = new Set(res.activeUsers.map((u) => u?.socketId).filter(Boolean));
            setRemoteCursors((prev) => filterEntriesByKeys(prev, activeIds));
            setRemoteDrafts((prev) => filterEntriesByKeys(prev, activeIds));
          }
          setSyncError('');
          pumpSyncQueueRef.current?.();
        }
      );
    };

    // Initial join and every reconnect use the same handler. History is also
    // retried if its first load or save did not finish.
    const handleSocketConnect = () => {
      setConnectionStatus('connected');
      if (!currentBoardId) return;
      joinBoard();
      if (!historyLoadedRef.current) loadHistoryRef.current?.(currentBoardId);
      else if (historySaveStateRef.current.dirty) persistHistoryRef.current?.();
    };

    const handleSocketDisconnect = (reason) => {
      setConnectionStatus(socket.active ? 'reconnecting' : 'offline');
      setRemoteCursors({});
      setRemoteDrafts({});
      cursorSeenRef.current.clear();
      draftSeenRef.current.clear();
      cursorThrottleRef.current?.cancel();
      if (draftSenderRef.current.timer) {
        clearTimeout(draftSenderRef.current.timer);
        draftSenderRef.current.timer = null;
      }
      draftSenderRef.current.pending = null;
      pendingOpsRef.current.forEach((entry) => {
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        entry.sending = false;
        entry.attempts = 0;
      });
      syncBusyRef.current = false;
      if (pendingOpsRef.current.size > 0) {
        setSyncError('Connection lost. Changes are waiting to sync.');
      }
      if (reason === 'io server disconnect') {
        socket.connect();
      }
    };

    const handleSocketConnectError = () => {
      if (socket.active === false) {
        setConnectionStatus('offline');
        setSyncError('Could not connect to live sync. Check your connection and try again.');
      } else {
        setConnectionStatus('reconnecting');
      }
    };

    const onElementCreated = (newElem) => {
      const element = normalizeBoardElements([newElem])[0];
      if (!element || !isValidSyncedElement(element)) return;
      serverEventVersionRef.current += 1;
      const key = String(element.id);
      draftSeenRef.current.delete(key);
      setRemoteDrafts((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      commitElements(upsertBoardElement(elementsRef.current, element));
    };

    const onElementUpdated = (updatedElem) => {
      const element = normalizeBoardElements([updatedElem])[0];
      if (!element || !isValidSyncedElement(element)) return;
      serverEventVersionRef.current += 1;
      const existing = elementsRef.current.find((el) => String(el.id) === String(element.id));
      const merged = existing ? { ...existing, ...element } : element;
      commitElements(upsertBoardElement(elementsRef.current, merged));
    };

    const onElementDeleted = (elemId) => {
      if (elemId === undefined || elemId === null) return;
      serverEventVersionRef.current += 1;
      const key = String(elemId);
      draftSeenRef.current.delete(key);
      setRemoteDrafts((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      commitElements(removeElementById(elementsRef.current, elemId));
      setSelectedId((id) => (String(id) === key ? null : id));
    };

    const onBoardCleared = () => {
      serverEventVersionRef.current += 1;
      draftSeenRef.current.clear();
      setRemoteDrafts({});
      commitElements([]);
      clearHistory();
    };

    // Another editor replaced the canvas with a template. Replace the local
    // canvas with the same elements so every collaborator sees the change.
    const onBoardReplaced = (payload) => {
      if (!payload || String(payload.boardId) !== String(currentBoardId)) return;
      serverEventVersionRef.current += 1;
      const next = Array.isArray(payload.elements)
        ? normalizeBoardElements(payload.elements).filter(isValidSyncedElement)
        : [];
      draftSeenRef.current.clear();
      setRemoteDrafts({});
      commitElements(next);
      setSelectedId(null);
      clearHistory();
    };

    // Another editor changed the background. Apply it without creating a
    // local history entry, and ignore our own echo to prevent loops.
    const onBoardBackground = (payload) => {
      if (!payload || String(payload.boardId) !== String(currentBoardId)) return;
      if (payload.sourceClientId && payload.sourceClientId === clientIdRef.current) return;
      if (!payload.background) return;
      setCommittedBackground(payload.background);
    };

    // Another collaborator undid, redid or restored the canvas. Apply only
    // the changed elements; unrelated local history stays intact.
    const onBoardPatched = (payload) => {
      if (!payload || String(payload.boardId) !== String(currentBoardId)) return;
      if (payload.sourceClientId && payload.sourceClientId === clientIdRef.current) return;
      serverEventVersionRef.current += 1;
      const next = applyElementPatchPayload(elementsRef.current, payload);
      commitElements(next);
      setSelectedId((id) =>
        id && next.some((el) => String(el.id) === String(id)) ? id : null
      );
    };

    const onCursorMoved = (payload) => {
      if (!payload || typeof payload.socketId !== 'string') return;
      if (payload.socketId === socket.id) return;
      const x = Number(payload.x);
      const y = Number(payload.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      cursorSeenRef.current.set(payload.socketId, Date.now());
      setRemoteCursors((prev) =>
        mergeRemoteCursor(prev, {
          socketId: payload.socketId,
          userName: payload.userName,
          avatarColor: payload.avatarColor,
          x,
          y,
        })
      );
    };

    const onActiveUsersChanged = (users) => {
      if (!Array.isArray(users)) return;
      setCollaborators(users);
      const activeIds = new Set(users.map((u) => u?.socketId).filter(Boolean));
      setRemoteCursors((prev) => filterEntriesByKeys(prev, activeIds));
      setRemoteDrafts((prev) => {
        const next = filterEntriesByKeys(prev, activeIds);
        if (next !== prev) {
          for (const id of Object.keys(prev)) {
            if (!next[id]) draftSeenRef.current.delete(id);
          }
        }
        return next;
      });
      for (const id of Array.from(cursorSeenRef.current.keys())) {
        if (!activeIds.has(id)) cursorSeenRef.current.delete(id);
      }
    };

    const onUserLeft = (payload) => {
      const socketId = payload?.socketId;
      if (!socketId) return;
      cursorSeenRef.current.delete(socketId);
      setRemoteCursors((prev) => removeRemoteCursor(prev, socketId));
      setRemoteDrafts((prev) => {
        let changed = false;
        const next = {};
        for (const [id, draft] of Object.entries(prev)) {
          if (draft.socketId === socketId) {
            changed = true;
            draftSeenRef.current.delete(id);
          } else {
            next[id] = draft;
          }
        }
        return changed ? next : prev;
      });
    };

    const onElementDraft = (payload) => {
      if (!payload || String(payload.boardId) !== String(currentBoardId)) return;
      if (!payload.socketId || payload.socketId === socket.id) return;
      const draft = normalizeDraftStroke(payload.draft || payload.element);
      if (!draft) return;
      draftSeenRef.current.set(draft.id, Date.now());
      setRemoteDrafts((prev) => {
        const existing = prev[draft.id];
        const last = draft.points[draft.points.length - 1];
        const existingLast = existing?.points?.[existing.points.length - 1];
        if (
          existing &&
          existing.socketId === payload.socketId &&
          existing.points?.length === draft.points.length &&
          existingLast?.x === last?.x &&
          existingLast?.y === last?.y
        ) {
          return prev;
        }
        return { ...prev, [draft.id]: { ...draft, socketId: payload.socketId } };
      });
    };

    const onElementDraftEnd = (payload) => {
      if (!payload || String(payload.boardId) !== String(currentBoardId)) return;
      const elementId = payload.elementId ?? payload.id;
      if (elementId === undefined || elementId === null) return;
      const key = String(elementId);
      draftSeenRef.current.delete(key);
      setRemoteDrafts((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    };

    // The server rejected an optimistic change. Revert queued changes and lock editing.
    const onPermissionDenied = (payload) => {
      const message =
        payload?.message || 'View-only permissions: this change was not saved.';
      rejectAllPending(message);
      applyBoardRole('viewer');
    };

    socket.on('connect', handleSocketConnect);
    socket.on('disconnect', handleSocketDisconnect);
    socket.on('connect_error', handleSocketConnectError);
    socket.on('element_created', onElementCreated);
    socket.on('element_updated', onElementUpdated);
    socket.on('element_deleted', onElementDeleted);
    socket.on('board_cleared', onBoardCleared);
    socket.on('board_replaced', onBoardReplaced);
    socket.on('board_patched', onBoardPatched);
    socket.on('board_background', onBoardBackground);
    socket.on('cursor_moved', onCursorMoved);
    socket.on('active_users_changed', onActiveUsersChanged);
    socket.on('user_left', onUserLeft);
    socket.on('element_draft', onElementDraft);
    socket.on('element_draft_end', onElementDraftEnd);
    socket.on('permission_denied', onPermissionDenied);

    const connectedSocket = connectSocket();
    if (connectedSocket.connected) {
      handleSocketConnect();
    } else {
      setConnectionStatus('connecting');
    }

    return () => {
      if (socket.connected) socket.emit('leave_board', { boardId: currentBoardId });
      socket.off('connect', handleSocketConnect);
      socket.off('disconnect', handleSocketDisconnect);
      socket.off('connect_error', handleSocketConnectError);
      socket.off('element_created', onElementCreated);
      socket.off('element_updated', onElementUpdated);
      socket.off('element_deleted', onElementDeleted);
      socket.off('board_cleared', onBoardCleared);
      socket.off('board_replaced', onBoardReplaced);
      socket.off('board_patched', onBoardPatched);
      socket.off('board_background', onBoardBackground);
      socket.off('cursor_moved', onCursorMoved);
      socket.off('active_users_changed', onActiveUsersChanged);
      socket.off('user_left', onUserLeft);
      socket.off('element_draft', onElementDraft);
      socket.off('element_draft_end', onElementDraftEnd);
      socket.off('permission_denied', onPermissionDenied);
      pendingOpsRef.current.forEach((entry) => {
        if (entry.timer) clearTimeout(entry.timer);
      });
      pendingOpsRef.current.clear();
      syncBusyRef.current = false;
      if (draftSenderRef.current.timer) {
        clearTimeout(draftSenderRef.current.timer);
        draftSenderRef.current.timer = null;
      }
      draftSenderRef.current.pending = null;
      cursorThrottleRef.current?.reset();
    };
  }, [
    currentBoardId,
    commitElements,
    clearHistory,
    seedPendingTemplateHistory,
    setCommittedBackground,
    applyBoardRole,
    rejectAllPending,
  ]);

  // Load saved board details, elements and this user's history from MongoDB.
  // Opening a different board resets the stacks first so boards never mix.
  useEffect(() => {
    let cancelled = false;
    boardIdRef.current = currentBoardId;
    historyLoadedRef.current = false;
    if (historyRetryTimerRef.current) {
      clearTimeout(historyRetryTimerRef.current);
      historyRetryTimerRef.current = null;
    }
    historySaveStateRef.current = { saving: false, pending: false, dirty: false };
    historyRef.current = { undo: [], redo: [] };
    syncHistoryUi();

    loadHistoryForBoard(currentBoardId);
    const requestVersion = serverEventVersionRef.current;

    boardApi
      .getBoard(currentBoardId)
      .then((loaded) => {
        if (cancelled || !loaded) return;
        if (Array.isArray(loaded.elements) && serverEventVersionRef.current === requestVersion) {
          const normalized = normalizeBoardElements(loaded.elements).filter(isValidSyncedElement);
          const merged = pendingOpsRef.current.size
            ? applyPendingOperations(normalized, pendingOpsRef.current.values())
            : normalized;
          commitElements(merged);
          seedPendingTemplateHistory(normalized);
        }
        if (loaded.title) setBoardTitle(loaded.title);
        if (Array.isArray(loaded.collaborators)) setCollaborators(loaded.collaborators);
        if (loaded.role) applyBoardRole(loaded.role);
        setCommittedBackground(backgroundFromBoard(loaded));
      })
      .catch(() => {
        // Socket join may still hydrate the board. Keep the current canvas.
      });
    return () => {
      cancelled = true;
      if (historyRetryTimerRef.current) {
        clearTimeout(historyRetryTimerRef.current);
        historyRetryTimerRef.current = null;
      }
    };
  }, [
    currentBoardId,
    commitElements,
    syncHistoryUi,
    seedPendingTemplateHistory,
    loadHistoryForBoard,
    setCommittedBackground,
    applyBoardRole,
  ]);

  // ── Live drawing drafts, cursors and Pointer Events ────────────────────────
  const stopDraftSender = () => {
    const sender = draftSenderRef.current;
    if (sender.timer) {
      clearTimeout(sender.timer);
      sender.timer = null;
    }
    sender.pending = null;
  };

  const flushLiveDraft = (immediate = false) => {
    const sender = draftSenderRef.current;
    if (!sender.pending) return;
    const socket = getSocket();
    if (!socket || !socket.connected) {
      sender.pending = null;
      return;
    }
    const now = Date.now();
    const elapsed = now - sender.lastSentAt;
    if (immediate || elapsed >= 50) {
      if (sender.timer) {
        clearTimeout(sender.timer);
        sender.timer = null;
      }
      const draft = sender.pending;
      sender.pending = null;
      sender.lastSentAt = now;
      socket.emit('element_draft', { boardId: currentBoardId, draft });
    } else if (!sender.timer) {
      sender.timer = setTimeout(() => {
        sender.timer = null;
        flushLiveDraft(true);
      }, 50 - elapsed);
    }
  };

  const queueLiveDraft = (draft) => {
    draftSenderRef.current.pending = draft;
    flushLiveDraft(false);
  };

  const endLiveDraft = (elementId) => {
    stopDraftSender();
    const socket = getSocket();
    if (socket && socket.connected) {
      socket.emit('element_draft_end', { boardId: currentBoardId, elementId });
    }
  };

  const releasePointerCapture = (pointerId) => {
    try {
      if (
        pointerId !== undefined &&
        containerRef.current?.releasePointerCapture &&
        containerRef.current.hasPointerCapture?.(pointerId)
      ) {
        containerRef.current.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore capture release errors after pointercancel.
    }
  };

  const pushCursorPoint = (point) => {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return;
    cursorThrottleRef.current?.push({ x: point.x, y: point.y });
  };

  const finishPointerInteraction = (cancelled, pointerId) => {
    const active = activePointerRef.current;
    if (!active) return;
    if (pointerId !== undefined && active.pointerId !== pointerId) return;
    activePointerRef.current = null;
    releasePointerCapture(active.pointerId);
    setIsPanning(false);
    eraseHoverRef.current = false;

    if (active.mode === 'stroke') {
      const path = currentPathRef.current;
      currentPathRef.current = null;
      setCurrentPath(null);
      if (path) {
        endLiveDraft(path.id);
        if (!cancelled && path.points && path.points.length > 1) {
          const before = elementsRef.current;
          const historyBefore = historyRef.current;
          const next = [...before, path];
          commitElements(next);
          recordAction('Draw stroke', diffPatches(before, next, [path.id]));
          emitWithRollback(
            'element_created',
            { boardId: currentBoardId, element: path },
            { elements: before, history: historyBefore }
          );
        }
      }
    }

    // Consecutive drag events are not recorded. One entry per finished drag.
    if (active.mode === 'drag') {
      const dragStart = dragStartRef.current;
      const dragged = dragStart
        ? elementsRef.current.find((el) => String(el.id) === String(dragStart.id))
        : null;
      dragStartRef.current = null;
      if (cancelled) {
        if (dragStart?.beforeElements) commitElements(dragStart.beforeElements);
      } else if (dragged && dragStart && dragStart.id === dragged.id) {
        const patches = diffPatches([dragStart.before], [dragged], [dragged.id]);
        if (patches.length) {
          const historyBefore = historyRef.current;
          recordAction(`Move ${elementTypeLabel(dragged)}`, patches);
          emitWithRollback(
            'element_updated',
            { boardId: currentBoardId, element: dragged },
            {
              elements: dragStart.beforeElements || elementsRef.current,
              history: historyBefore,
            }
          );
        }
      }
      setDraggingId(null);
    }
  };

  const handlePointerDown = (e) => {
    if (!containerRef.current || canvasLocked) return;
    // Only one active pointer draws or drags. Extra fingers are ignored.
    if (activePointerRef.current) return;
    if (!isPrimaryPointer(e)) return;

    const wantsPan =
      isMiddleButtonPointer(e) ||
      e.spaceKey ||
      (activeTool === 'select' && e.target === containerRef.current);
    if (wantsPan) {
      e.preventDefault?.();
      activePointerRef.current = {
        pointerId: e.pointerId,
        mode: 'pan',
        pointerType: e.pointerType || 'mouse',
      };
      capturePointer(e.pointerId);
      setIsPanning(true);
      gesturePanStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      return;
    }

    if (!isPrimaryPointerButton(e)) return;
    if (isViewOnly) return;

    const rect = containerRef.current.getBoundingClientRect();
    const point = toCanvasPoint(e, rect, pan, zoom);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

    if (activeTool === 'eraser') {
      e.preventDefault?.();
      activePointerRef.current = {
        pointerId: e.pointerId,
        mode: 'erase',
        pointerType: e.pointerType || 'mouse',
      };
      capturePointer(e.pointerId);
      eraseHoverRef.current = true;
      deleteElementAtPoint(point.x, point.y);
      return;
    }

    if (activeTool === 'pen') {
      e.preventDefault?.();
      activePointerRef.current = {
        pointerId: e.pointerId,
        mode: 'stroke',
        pointerType: e.pointerType || 'mouse',
      };
      capturePointer(e.pointerId);
      const pressure = getPointerPressure(e, e.pointerType || 'mouse');
      const firstPoint =
        pressure === null
          ? { x: point.x, y: point.y }
          : { x: point.x, y: point.y, pressure };
      const path = {
        id: makeElementId('stroke'),
        type: 'stroke',
        color: activeColor,
        width: strokeWidth,
        dashed: isDashed,
        points: [firstPoint],
      };
      currentPathRef.current = path;
      setCurrentPath(path);
      draftSenderRef.current.lastSentAt = 0;
      draftSenderRef.current.pending = null;
      return;
    }

    // Add one new element as one history action (one entry per action).
    const addElement = (element, label) => {
      const before = elementsRef.current;
      const historyBefore = historyRef.current;
      const next = [...before, element];
      commitElements(next);
      recordAction(label, diffPatches(before, next, [element.id]));
      emitWithRollback(
        'element_created',
        { boardId: currentBoardId, element },
        { elements: before, history: historyBefore }
      );
      setActiveTool('select');
      setSelectedId(element.id);
    };

    if (activeTool === 'sticky') {
      const newSticky = {
        id: makeElementId('sticky'),
        type: 'sticky',
        x: snapToGrid ? Math.round(point.x / 16) * 16 : point.x,
        y: snapToGrid ? Math.round(point.y / 16) * 16 : point.y,
        color: activeColor === '#7F1D3F' ? '#FFF8F0' : activeColor,
        textColor: '#292323',
        data: {
          tag: 'Quick Note',
          text: 'Double click to edit note content...',
          author: `${user?.name || 'Collaborator'}, ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        }
      };
      addElement(newSticky, 'Add sticky note');
    } else if (activeTool === 'rect') {
      const newRect = {
        id: makeElementId('rect'),
        type: 'rect',
        x: point.x,
        y: point.y,
        width: 200,
        height: 120,
        stroke: activeColor,
        strokeWidth,
        dashed: isDashed,
        fill: `${activeColor}15`
      };
      addElement(newRect, 'Add rectangle');
    } else if (activeTool === 'circle') {
      const newCircle = {
        id: makeElementId('circle'),
        type: 'circle',
        x: point.x,
        y: point.y,
        radius: 60,
        stroke: activeColor,
        strokeWidth,
        fill: `${activeColor}15`
      };
      addElement(newCircle, 'Add circle');
    } else if (activeTool === 'system') {
      const newSystem = {
        id: makeElementId('sys'),
        type: 'system-node',
        x: snapToGrid ? Math.round(point.x / 16) * 16 : point.x,
        y: snapToGrid ? Math.round(point.y / 16) * 16 : point.y,
        data: {
          category: 'Distributed Component',
          version: 'v1.0.0',
          title: 'REDIS CACHE CLUSTER',
          subtitle: 'Distributed In-Memory Key-Value Store',
          latency: '2.4ms',
          uptime: '99.99%',
          pods: '3 Replicas active',
          throughput: '85k ops/sec',
          statusColor: '#7F1D3F'
        }
      };
      addElement(newSystem, 'Add architecture card');
    } else if (activeTool === 'text') {
      const textVal = window.prompt('Enter canvas text label:', 'New Architecture Component');
      if (textVal) {
        const newText = {
          id: makeElementId('text'),
          type: 'text',
          x: point.x,
          y: point.y,
          color: activeColor,
          text: textVal,
          fontSize: 16
        };
        addElement(newText, 'Add text');
      } else {
        setActiveTool('select');
      }
    }
  };

  const handlePointerMove = (e) => {
    if (!containerRef.current) return;
    const active = activePointerRef.current;
    if (active && e.pointerId !== active.pointerId) return;
    if (active && active.pointerType === 'mouse' && e.buttons === 0) {
      finishPointerInteraction(false, active.pointerId);
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    const point = toCanvasPoint(e, rect, pan, zoom);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

    if (active || e.pointerType !== 'touch') {
      pushCursorPoint(point);
    }
    if (!active) return;

    if (active.mode === 'pan') {
      setPan({
        x: e.clientX - gesturePanStartRef.current.x,
        y: e.clientY - gesturePanStartRef.current.y,
      });
      return;
    }

    if (active.mode === 'erase' && activeTool === 'eraser' && !isViewOnly && !canvasLocked) {
      deleteElementAtPoint(point.x, point.y);
      return;
    }

    if (active.mode === 'stroke' && activeTool === 'pen') {
      const current = currentPathRef.current;
      if (!current) return;
      const native = e.nativeEvent || e;
      let samples = [];
      try {
        if (typeof native.getCoalescedEvents === 'function') {
          samples = native.getCoalescedEvents() || [];
        }
      } catch {
        samples = [];
      }
      if (!samples.length) samples = [native];
      const nextPoints = current.points.slice();
      samples.forEach((sample) => {
        const samplePoint = toCanvasPoint(sample, rect, pan, zoom);
        if (!Number.isFinite(samplePoint.x) || !Number.isFinite(samplePoint.y)) return;
        const last = nextPoints[nextPoints.length - 1];
        if (last && last.x === samplePoint.x && last.y === samplePoint.y) return;
        const pressure = getPointerPressure(sample, active.pointerType);
        nextPoints.push(
          pressure === null
            ? { x: samplePoint.x, y: samplePoint.y }
            : { x: samplePoint.x, y: samplePoint.y, pressure }
        );
      });
      const next = { ...current, points: nextPoints };
      currentPathRef.current = next;
      setCurrentPath(next);
      queueLiveDraft(next);
      return;
    }

    const dragId = dragStartRef.current?.id || draggingId;
    if (dragId && !isViewOnly && !canvasLocked) {
      const snappedX = snapToGrid
        ? Math.round((point.x - dragOffset.x) / 16) * 16
        : point.x - dragOffset.x;
      const snappedY = snapToGrid
        ? Math.round((point.y - dragOffset.y) / 16) * 16
        : point.y - dragOffset.y;
      const next = elementsRef.current.map((el) =>
        String(el.id) === String(dragId) ? { ...el, x: snappedX, y: snappedY } : el
      );
      commitElements(next);
    }
  };

  const handlePointerUp = (e) => {
    const active = activePointerRef.current;
    if (!active) return;
    if (e && e.pointerId !== undefined && e.pointerId !== active.pointerId) return;
    finishPointerInteraction(false, active.pointerId);
  };

  const handlePointerCancel = (e) => {
    const active = activePointerRef.current;
    if (!active) return;
    if (e && e.pointerId !== undefined && e.pointerId !== active.pointerId) return;
    finishPointerInteraction(true, active.pointerId);
  };

  const handleLostPointerCapture = (e) => {
    const active = activePointerRef.current;
    if (!active) return;
    if (e && e.pointerId !== undefined && e.pointerId !== active.pointerId) return;
    // Capture can be lost without pointerup. Finish normally so a stroke is not lost.
    finishPointerInteraction(false, active.pointerId);
  };

  const handlePointerLeave = () => {
    if (!activePointerRef.current) {
      cursorThrottleRef.current?.flush();
    }
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
    setZoom((prev) => Math.min(Math.max(prev * zoomFactor, 0.25), 3));
  };

  const handleDeleteSelected = useCallback(
    (targetId) => {
      const idToDelete = typeof targetId === 'string' ? targetId : selectedId;
      if (!idToDelete) return;
      deleteElementById(idToDelete, 'Delete');
    },
    [selectedId, deleteElementById]
  );

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      const historyShortcut = resolveHistoryShortcut(e);
      if (historyShortcut) {
        e.preventDefault();
        if (historyShortcut === 'undo') handleUndo();
        else handleRedo();
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') {
        setHistoryOpen(false);
        return;
      }
      if (isViewOnly) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        handleDeleteSelected();
      } else if (e.key === 'v' || e.key === 'V') {
        setActiveTool('select');
      } else if (e.key === 'p' || e.key === 'P') {
        setActiveTool('pen');
      } else if (e.key === 'e' || e.key === 'E') {
        setActiveTool('eraser');
      } else if (e.key === 's' || e.key === 'S') {
        setActiveTool('sticky');
      } else if (e.key === 'r' || e.key === 'R') {
        setActiveTool('rect');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleDeleteSelected, handleUndo, handleRedo, setActiveTool, isViewOnly]);

  const handleSaveTitle = () => {
    setIsEditingTitle(false);
    if (boardTitle.trim() && onUpdateBoard) {
      onUpdateBoard(currentBoardId, { title: boardTitle.trim() });
    }
  };

  // Export the current canvas as a PNG. The background colour and pattern are
  // drawn first, then all elements, so the image includes the background.
  const handleExportPng = useCallback(() => {
    if (typeof document === 'undefined') return;
    try {
      const canvas = document.createElement('canvas');
      drawBoardToCanvas(canvas, {
        background: backgroundRef.current,
        elements: elementsRef.current,
      });
      const safeTitle = (boardTitle || 'boardly-board')
        .replace(/[^a-z0-9-_]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || 'boardly-board';
      const download = (url, revoke = false) => {
        const link = document.createElement('a');
        link.href = url;
        link.download = `${safeTitle}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        if (revoke) URL.revokeObjectURL(url);
      };
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob((blob) => {
          if (!blob) return;
          download(URL.createObjectURL(blob), true);
        }, 'image/png');
      } else {
        download(canvas.toDataURL('image/png'));
      }
    } catch {
      // Export is best effort; the canvas stays unchanged on failure.
      window.alert('Could not export PNG.');
    }
  }, [boardTitle]);

  return (
    <div className="relative w-full h-screen overflow-hidden bg-[#FAF6F2] select-none font-sans text-[#292323]">
      {/* Top Shell Navbar with Burgundy & Cream Theme */}
      <header className="fixed top-0 left-0 right-0 h-16 z-50 bg-white/95 backdrop-blur-xl border-b border-[#E8DDD8] shadow-xs flex items-center justify-between px-4">
        {/* Left: Brand, Back, Board Title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBackToDashboard}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[#786C6C] hover:text-[#292323] hover:bg-[#FAF6F2] transition-colors text-xs font-semibold"
          >
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            <span className="hidden sm:inline">Dashboard</span>
          </button>

          <div className="h-5 w-px bg-[#E8DDD8]"></div>

          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#FFF8F0] text-[#7F1D3F] flex items-center justify-center shrink-0 border border-[#E8DDD8]">
              <span className="material-symbols-outlined text-[18px]">draw</span>
            </div>

            {isEditingTitle ? (
              <input
                type="text"
                autoFocus
                value={boardTitle}
                onChange={(e) => setBoardTitle(e.target.value)}
                onBlur={handleSaveTitle}
                onKeyDown={(e) => e.key === 'Enter' && handleSaveTitle()}
                className="bg-[#FAF6F2] px-2 py-1 rounded text-sm text-[#292323] font-semibold outline-none border border-[#7F1D3F]"
              />
            ) : (
              <h3
                onClick={() => !isViewOnly && setIsEditingTitle(true)}
                className="font-headline font-bold text-sm text-[#292323] truncate max-w-[200px] md:max-w-md cursor-pointer hover:text-[#7F1D3F] transition-colors"
                title="Click to rename"
              >
                {boardTitle}
              </h3>
            )}
          </div>

          {/* View Only Mode Indicator. Viewers cannot switch to edit. */}
          {isViewer ? (
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide flex items-center gap-1 border bg-[#FFF8F0] text-[#7F1D3F] border-[#E8B7C2]">
              <span className="material-symbols-outlined text-[13px]">visibility</span>
              <span>View-Only</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setIsViewOnly(!isViewOnly)}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide flex items-center gap-1 border transition-colors ${
                isViewOnly
                  ? 'bg-[#FFF8F0] text-[#7F1D3F] border-[#E8B7C2]'
                  : 'bg-[#FAF6F2] text-[#292323] border-[#E8DDD8]'
              }`}
            >
              <span className="material-symbols-outlined text-[13px]">
                {isViewOnly ? 'visibility' : 'edit'}
              </span>
              <span>{isViewOnly ? 'View-Only' : 'Editor'}</span>
            </button>
          )}
        </div>

        {/* Center: Quick Links */}
        <nav className="hidden xl:flex items-center gap-4 text-xs font-medium text-[#786C6C]">
          <span className="text-[#7F1D3F] font-bold cursor-pointer">Canvas</span>
          <span className="hover:text-[#292323] cursor-pointer" onClick={onOpenTemplates}>Templates</span>
          <span className="hover:text-[#292323] cursor-pointer" onClick={() => setHistoryOpen(true)}>History</span>
          <span className="hover:text-[#292323] cursor-pointer" onClick={handleExportPng}>Export</span>
        </nav>

        {/* Right Controls: Zoom, Settings, Collaborators, Share */}
        <div className="flex items-center gap-2">
          {/* Zoom Controls */}
          <div className="hidden sm:flex items-center bg-[#FAF6F2] px-2 py-1 rounded-lg gap-1 border border-[#E8DDD8]">
            <button
              onClick={() => setZoom((z) => Math.max(z - 0.15, 0.3))}
              className="w-6 h-6 flex items-center justify-center text-[#786C6C] hover:text-[#292323] hover:bg-white rounded transition-colors"
              title="Zoom out"
            >
              <span className="material-symbols-outlined text-[15px]">remove</span>
            </button>
            <span className="text-xs font-mono font-semibold px-1 min-w-[40px] text-center text-[#292323]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(z + 0.15, 2.5))}
              className="w-6 h-6 flex items-center justify-center text-[#786C6C] hover:text-[#292323] hover:bg-white rounded transition-colors"
              title="Zoom in"
            >
              <span className="material-symbols-outlined text-[15px]">add</span>
            </button>
          </div>

          {/* Settings Trigger */}
          <button
            onClick={() => setSettingsOpen(!settingsOpen)}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#786C6C] hover:bg-[#FAF6F2] hover:text-[#292323] transition-colors"
            title="Canvas Settings"
          >
            <span className="material-symbols-outlined text-[20px]">tune</span>
          </button>

          {/* Active Collaborators Avatars */}
          <AvatarGroup users={collaborators} max={3} size="sm" />

          {/* Minimal live sync status */}
          <div
            data-connection-status={connectionStatus}
            title="Live sync status"
            className="hidden sm:flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[#E8DDD8] bg-[#FAF6F2] text-[10px] font-semibold text-[#786C6C]"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                connectionStatus === 'connected'
                  ? 'bg-emerald-500'
                  : connectionStatus === 'connecting'
                    ? 'bg-[#B8AEA9] animate-pulse'
                    : connectionStatus === 'offline'
                      ? 'bg-rose-500'
                      : 'bg-amber-500 animate-pulse'
              }`}
            ></span>
            <span>{connectionLabel}</span>
          </div>

          {/* Save current board as a reusable personal template */}
          <button
            type="button"
            onClick={() => setSaveTemplateOpen(true)}
            disabled={isViewOnly}
            title="Save this board as a reusable template"
            className="h-8 inline-flex items-center gap-1.5 px-2.5 sm:px-3 rounded-xl border border-[#E8DDD8] bg-white hover:bg-[#FFF8F0] hover:border-[#E8B7C2] text-xs font-semibold text-[#292323] hover:text-[#7F1D3F] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">bookmark_add</span>
            <span className="hidden lg:inline">Save as Template</span>
          </button>

          {/* Share Button with Burgundy Theme */}
          <Button
            size="sm"
            variant="primary"
            onClick={() => setShareOpen(true)}
            icon={<span className="material-symbols-outlined text-[16px]">person_add</span>}
          >
            <span className="hidden sm:inline">Share</span>
          </Button>
        </div>
      </header>

      {/* Settings Dropdown Popover */}
      <SettingsDropdown
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        gridStyle={gridStyle}
        onGridStyleChange={(style) => {
          if (isViewOnly || canvasLocked) return;
          const pattern = style === 'dots' ? 'dots' : style === 'blank' ? 'plain' : 'grid';
          applyBackgroundChange({
            ...backgroundRef.current,
            pattern,
            type: pattern === 'plain' ? 'solid' : 'pattern',
          });
        }}
        snapToGrid={snapToGrid}
        onSnapToggle={() => setSnapToGrid(!snapToGrid)}
        canvasTheme={canvasTheme}
        onThemeToggle={() => setCanvasTheme(t => t === 'dark' ? 'light' : 'dark')}
        showCursors={showCursors}
        onCursorsToggle={() => setShowCursors(!showCursors)}
        onClearBoard={() => {
          if (isViewOnly || canvasLocked) return;
          const before = elementsRef.current;
          if (!before.length) return;
          const historyBefore = historyRef.current;
          commitElements([]);
          recordAction('Clear canvas', diffPatches(before, [], before.map((e) => e.id)));
          emitWithRollback(
            'clear_board',
            { boardId: currentBoardId },
            { elements: before, history: historyBefore }
          );
        }}
      />

      {/* Background Customization Panel */}
      <BackgroundPanel
        isOpen={backgroundOpen}
        onClose={() => {
          setBackgroundOpen(false);
          setBackgroundPreview(null);
        }}
        background={background}
        onPreview={(draft) => setBackgroundPreview(normalizeBackground(draft, backgroundRef.current))}
        onApply={applyBackgroundChange}
        recentColors={recentColors}
        disabled={isViewOnly || canvasLocked}
      />

      {/* History Panel */}
      <HistoryPanel
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        undoEntries={historyUi.undo}
        redoEntries={historyUi.redo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onJump={handleJumpTo}
        canUndo={canUndo}
        canRedo={canRedo}
        busy={historyBusy}
        disabled={isViewOnly || canvasLocked}
      />

      {historyError && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[80] px-4 py-2.5 rounded-2xl border border-[#E8B7C2] bg-white shadow-[0_12px_40px_rgba(41,35,35,0.18)] text-xs font-semibold text-[#7F1D3F] flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px]">error</span>
          {historyError}
        </div>
      )}

      {permissionError && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[80] px-4 py-2.5 rounded-2xl border border-[#E8B7C2] bg-white shadow-[0_12px_40px_rgba(41,35,35,0.18)] text-xs font-semibold text-[#7F1D3F] flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px]">lock</span>
          {permissionError}
        </div>
      )}

      {syncError && (
        <div className="fixed bottom-32 left-1/2 -translate-x-1/2 z-[80] max-w-[90vw] px-4 py-2.5 rounded-2xl border border-[#E8B7C2] bg-white shadow-[0_12px_40px_rgba(41,35,35,0.18)] text-xs font-semibold text-[#7F1D3F] flex items-center gap-2 text-center">
          <span className="material-symbols-outlined text-[18px]">sync_problem</span>
          {syncError}
        </div>
      )}

      {/* Share Modal Popover */}
      <ShareModal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        board={board}
        onAddCollaborator={onAddCollaborator}
      />

      {/* Save as Template dialog */}
      <SaveTemplateModal
        isOpen={saveTemplateOpen}
        onClose={() => setSaveTemplateOpen(false)}
        boardId={currentBoardId}
        elements={elements}
        onSaved={() => {
          setTemplateToast(true);
          setTimeout(() => setTemplateToast(false), 3500);
        }}
      />

      {templateToast && (
        <div className="fixed bottom-6 right-6 z-[80] px-4 py-3 rounded-2xl border border-[#E8DDD8] bg-white shadow-[0_12px_40px_rgba(41,35,35,0.18)] text-xs font-semibold text-[#292323] flex items-center gap-2 animate-fade-in-up">
          <span className="material-symbols-outlined text-[18px] text-[#7F1D3F]">check_circle</span>
          Saved to My Templates. Open the gallery to reuse it.
        </div>
      )}

      {/* View-Only Mode Banner */}
      {isViewOnly && (
        <div className="fixed top-16 left-0 right-0 z-30 bg-[#FFF8F0] backdrop-blur-md border-b border-[#E8B7C2] px-4 py-1.5 flex items-center justify-between text-xs text-[#7F1D3F]">
          <div className="flex items-center gap-2 mx-auto">
            <span className="material-symbols-outlined text-base text-[#7F1D3F]">visibility</span>
            <span className="font-semibold">View-Only Mode</span>
            <span className="text-[#7F1D3F]/80 hidden sm:inline">— You have read permissions for this canvas.</span>
          </div>
          {!isViewer && (
            <button
              onClick={() => setIsViewOnly(false)}
              className="text-[11px] px-2.5 py-0.5 rounded bg-[#7F1D3F] text-white font-bold hover:bg-[#651630] transition-colors"
            >
              Enable Edit
            </button>
          )}
        </div>
      )}

      {/* Main Canvas Container */}
      <div
        ref={containerRef}
        data-canvas-root="true"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
        style={{ backgroundColor: renderedBackground.color, touchAction: 'none' }}
        className={`w-full h-full pt-16 relative overflow-hidden cursor-${
          isPanning ? 'grabbing' : activeTool === 'pen' ? 'crosshair' : activeTool === 'eraser' ? 'cell' : 'default'
        }`}
      >
        {/* SVG Canvas Background Patterns (follow pan and zoom) */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none z-0" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern
              id="bg-dots-pat"
              width={24 * zoom}
              height={24 * zoom}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${pan.x} ${pan.y})`}
            >
              <circle
                cx={12 * zoom}
                cy={12 * zoom}
                r={1.25 * zoom}
                fill={patternColorFor(renderedBackground.color)}
                opacity={0.75}
              />
            </pattern>
            <pattern
              id="bg-grid-pat"
              width={24 * zoom}
              height={24 * zoom}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${pan.x} ${pan.y})`}
            >
              <path
                d={`M ${24 * zoom} 0 L 0 0 0 ${24 * zoom}`}
                fill="none"
                stroke={patternColorFor(renderedBackground.color)}
                strokeWidth={0.75 * zoom}
              />
            </pattern>
            <pattern
              id="bg-lines-pat"
              width={24 * zoom}
              height={24 * zoom}
              patternUnits="userSpaceOnUse"
              patternTransform={`translate(${pan.x} ${pan.y})`}
            >
              <path
                d={`M 0 0 L ${24 * zoom} 0`}
                fill="none"
                stroke={patternColorFor(renderedBackground.color)}
                strokeWidth={0.75 * zoom}
              />
            </pattern>
            <marker id="arrow-burgundy" markerWidth="6" markerHeight="6" refX="6" refY="5" viewBox="0 0 10 10" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#7F1D3F" />
            </marker>
          </defs>

          {/* Background Pattern Render */}
          {renderedBackground.pattern === 'dots' && (
            <rect width="100%" height="100%" fill="url(#bg-dots-pat)" />
          )}
          {renderedBackground.pattern === 'grid' && (
            <rect width="100%" height="100%" fill="url(#bg-grid-pat)" />
          )}
          {renderedBackground.pattern === 'lines' && (
            <rect width="100%" height="100%" fill="url(#bg-lines-pat)" />
          )}
        </svg>

        {/* Spatial HUD Coordinate Pill */}
        <div className="absolute top-20 left-6 z-20 flex items-center gap-2 bg-white/95 backdrop-blur-md px-3.5 py-1.5 rounded-full shadow-[0_4px_16px_rgba(41,35,35,0.06)] text-[#292323] border border-[#E8DDD8]">
          <span className="w-2 h-2 rounded-full bg-[#7F1D3F] animate-pulse"></span>
          <span className="text-[10px] font-bold tracking-wider text-[#786C6C] uppercase">
            {snapToGrid ? 'GRID SNAP: ACTIVE' : 'GRID SNAP: OFF'}
          </span>
          <span className="text-[#D6CECA]">|</span>
          <span className="text-[10px] text-[#292323] font-mono font-bold">
            X: {Math.round(-pan.x)} • Y: {Math.round(-pan.y)}
          </span>
          <span className="text-[#D6CECA]">|</span>
          <div className="flex items-center gap-1 text-[#786C6C] text-[10px] font-semibold">
            <span className="material-symbols-outlined text-[14px] text-[#7F1D3F]">visibility</span>
            <span>{collaborators.length} online</span>
          </div>
        </div>

        {/* Quick Canvas Action Pill (Top Right) */}
        <div className="absolute top-20 right-6 z-20 hidden md:flex items-center gap-1 bg-white/95 backdrop-blur-md px-2.5 py-1 rounded-full shadow-[0_4px_16px_rgba(41,35,35,0.06)] border border-[#E8DDD8]">
          <button
            onClick={handleUndo}
            disabled={!canUndo || isViewOnly || canvasLocked || historyBusy}
            title={!canUndo ? 'Nothing to undo' : 'Undo last action'}
            className="px-2 py-0.5 text-[#786C6C] hover:text-[#292323] disabled:text-[#B8AEA9] disabled:cursor-not-allowed disabled:hover:bg-transparent text-xs rounded-full hover:bg-[#FAF6F2] transition-colors flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[14px]">undo</span> Undo
          </button>
          <button
            onClick={handleRedo}
            disabled={!canRedo || isViewOnly || canvasLocked || historyBusy}
            title={!canRedo ? 'Nothing to redo' : 'Redo last undone action'}
            className="px-2 py-0.5 text-[#786C6C] hover:text-[#292323] disabled:text-[#B8AEA9] disabled:cursor-not-allowed disabled:hover:bg-transparent text-xs rounded-full hover:bg-[#FAF6F2] transition-colors flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[14px]">redo</span> Redo
          </button>
          <span className="w-px h-3.5 bg-[#E8DDD8]"></span>
          <button
            onClick={() => setCanvasLocked(!canvasLocked)}
            className={`px-2 py-0.5 text-xs rounded-full transition-colors flex items-center gap-1 ${
              canvasLocked ? 'text-rose-700 bg-rose-50 font-bold' : 'text-[#786C6C] hover:text-[#292323] hover:bg-[#FAF6F2]'
            }`}
          >
            <span className="material-symbols-outlined text-[14px]">
              {canvasLocked ? 'lock' : 'lock_open'}
            </span>
            {canvasLocked ? 'Locked' : 'Unlocked'}
          </button>
          <span className="w-px h-3.5 bg-[#E8DDD8]"></span>
          <button
            onClick={() => alert('Following live presenter viewport')}
            className="px-2.5 py-0.5 bg-[#FFF8F0] text-[#7F1D3F] text-xs rounded-full font-bold flex items-center gap-1 hover:bg-[#E8B7C2]/40 transition-colors border border-[#E8DDD8]"
          >
            <span className="material-symbols-outlined text-[14px]">near_me</span> Follow Presenter
          </button>
        </div>

        {/* Canvas World Layer (Transformed by pan & zoom) */}
        <div
          className="absolute inset-0 origin-top-left pointer-events-none z-10"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {/* SVG Strokes & Connectors Layer */}
          <svg className="absolute inset-0 w-[5000px] h-[5000px] pointer-events-none overflow-visible">
            {elements
              .filter((e) => e.type === 'stroke' || e.type === 'curve' || e.type === 'line' || e.type === 'arrow')
              .map((elem) => renderStrokePath(elem, elem.id))}

            {/* Live collaborator drafts, hidden once the final element arrives */}
            {Object.entries(remoteDrafts).map(([id, draft]) => {
              if (elements.some((el) => String(el.id) === String(id))) return null;
              return renderStrokePath(draft, `draft-${id}`, 0.75);
            })}

            {/* Currently drawing stroke */}
            {currentPath && currentPath.points?.length > 1 && renderStrokePath(currentPath, `local-${currentPath.id}`)}
          </svg>

          {/* Interactive Objects on Canvas */}
          {elements.map((elem) => {
            const isSelected = selectedId === elem.id;

            // 1. System Architecture Node Card
            if (elem.type === 'system-node') {
              return (
                <div
                  key={elem.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(elem.id);
                  }}
                  onPointerDown={(e) => beginDrag(e, elem)}
                  style={{
                    transform: `translate(${elem.x}px, ${elem.y}px)`,
                    outline: isSelected ? '2px dashed #7F1D3F' : undefined,
                    outlineOffset: isSelected ? '6px' : undefined,
                  }}
                  className={`absolute w-[330px] bg-white rounded-2xl shadow-[0_8px_30px_rgba(41,35,35,0.08)] p-5 cursor-grab active:cursor-grabbing hover:shadow-[0_12px_40px_rgba(41,35,35,0.12)] transition-shadow pointer-events-auto select-none border border-[#E8DDD8] ${
                    isSelected ? 'ring-2 ring-[#7F1D3F]/30' : ''
                  }`}
                >
                  {/* Selected Badge */}
                  {isSelected && (
                    <div className="absolute -top-7 left-0 bg-[#7F1D3F] text-white text-[11px] font-bold px-2.5 py-0.5 rounded shadow-xs flex items-center gap-1">
                      <span className="material-symbols-outlined text-[13px]">crop_free</span>
                      <span>Selected Node</span>
                    </div>
                  )}

                  {/* Node Header */}
                  <div className="flex items-center justify-between pb-2 mb-3 bg-[#FFF8F0] -mx-5 -mt-5 px-5 pt-3.5 rounded-t-2xl border-b border-[#E8DDD8]">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: elem.data?.statusColor || '#7F1D3F' }}
                      />
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#7F1D3F]">
                        {elem.data?.category || 'System Node'}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#786C6C] font-mono font-bold">
                      {elem.data?.version || 'v1.0.0'}
                    </span>
                  </div>

                  <h4 className="font-headline font-extrabold text-sm text-[#292323] tracking-tight leading-snug">
                    {elem.data?.title || 'ARCHITECTURE NODE'}
                  </h4>
                  <p className="text-xs text-[#786C6C] mt-0.5">
                    {elem.data?.subtitle || 'API Gateway, SSL & Distributed Routing'}
                  </p>

                  {/* Metrics Box */}
                  <div className="mt-3.5 pt-2.5 grid grid-cols-2 gap-2 bg-[#FAF6F2] p-2.5 rounded-xl border border-[#E8DDD8] font-mono">
                    <div>
                      <div className="text-[10px] text-[#786C6C]">Latency (p99)</div>
                      <div className="text-xs font-bold text-[#292323]">{elem.data?.latency || '14ms'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#786C6C]">Uptime SLA</div>
                      <div className="text-xs font-bold text-[#7F1D3F]">{elem.data?.uptime || '99.99%'}</div>
                    </div>
                  </div>

                  {/* Status Bar */}
                  <div className="mt-3 flex items-center justify-between text-[11px] text-[#786C6C] pt-1">
                    <span className="flex items-center gap-1.5 font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#7F1D3F]"></span>
                      {elem.data?.pods || '4 Pods healthy'}
                    </span>
                    <span className="font-mono text-[#786C6C] font-bold">{elem.data?.throughput || '12.4k req/s'}</span>
                  </div>

                  {/* Ports / Pins */}
                  <div className="absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 bg-white rounded-full shadow-md flex items-center justify-center border border-[#D6CECA]">
                    <div className="w-2 h-2 rounded-full bg-[#7F1D3F]"></div>
                  </div>
                  <div className="absolute -left-2 top-1/2 -translate-y-1/2 w-4 h-4 bg-white rounded-full shadow-md flex items-center justify-center border border-[#D6CECA]">
                    <div className="w-2 h-2 rounded-full bg-[#786C6C]"></div>
                  </div>
                </div>
              );
            }

            // 2. Sticky Notes
            if (elem.type === 'sticky') {
              return (
                <StickyNote
                  key={elem.id}
                  element={elem}
                  isSelected={isSelected}
                  isViewOnly={isViewOnly}
                  canvasLocked={canvasLocked}
                  onSelect={setSelectedId}
                  onPointerDown={(e) => beginDrag(e, elem)}
                  onUpdateText={(id, text) => {
                    if (isViewOnly || canvasLocked) return;
                    const before = elementsRef.current;
                    const current = before.find((el) => el.id === id) || elem;
                    if ((current.data?.text || '') === text) return;
                    const historyBefore = historyRef.current;
                    const updated = {
                      ...current,
                      data: { ...current.data, text }
                    };
                    const next = before.map((el) => (el.id === id ? updated : el));
                    commitElements(next);
                    recordAction('Edit sticky note', diffPatches(before, next, [id]));
                    emitWithRollback(
                      'element_updated',
                      { boardId: currentBoardId, element: updated },
                      { elements: before, history: historyBefore }
                    );
                  }}
                  onUpdateColor={(id, color) => {
                    if (isViewOnly || canvasLocked) return;
                    const before = elementsRef.current;
                    const current = before.find((el) => el.id === id) || elem;
                    if (current.color === color) return;
                    const historyBefore = historyRef.current;
                    const updated = { ...current, color };
                    const next = before.map((el) => (el.id === id ? updated : el));
                    commitElements(next);
                    recordAction('Change sticky note colour', diffPatches(before, next, [id]));
                    emitWithRollback(
                      'element_updated',
                      { boardId: currentBoardId, element: updated },
                      { elements: before, history: historyBefore }
                    );
                  }}
                  onDelete={handleDeleteSelected}
                />
              );
            }

            // 3. Rectangles
            if (elem.type === 'rect') {
              return (
                <div
                  key={elem.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(elem.id);
                  }}
                  onPointerDown={(e) => beginDrag(e, elem)}
                  style={{
                    transform: `translate(${elem.x}px, ${elem.y}px)`,
                    width: `${elem.width}px`,
                    height: `${elem.height}px`,
                    borderColor: elem.stroke || '#7F1D3F',
                    borderWidth: `${elem.strokeWidth || 2}px`,
                    borderStyle: elem.dashed ? 'dashed' : 'solid',
                    backgroundColor: elem.fill || '#7F1D3F15',
                    outline: isSelected ? '2px dashed #7F1D3F' : undefined,
                  }}
                  className="absolute rounded-xl pointer-events-auto cursor-grab shadow-2xs"
                />
              );
            }

            // 4. Circle
            if (elem.type === 'circle') {
              return (
                <div
                  key={elem.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(elem.id);
                  }}
                  onPointerDown={(e) => beginDrag(e, elem)}
                  style={{
                    transform: `translate(${elem.x - (elem.radius || 60)}px, ${elem.y - (elem.radius || 60)}px)`,
                    width: `${(elem.radius || 60) * 2}px`,
                    height: `${(elem.radius || 60) * 2}px`,
                    borderColor: elem.stroke || '#7F1D3F',
                    borderWidth: `${elem.strokeWidth || 2}px`,
                    backgroundColor: elem.fill || '#7F1D3F15',
                    outline: isSelected ? '2px dashed #7F1D3F' : undefined,
                  }}
                  className="absolute rounded-full pointer-events-auto cursor-grab shadow-2xs"
                />
              );
            }

            // 5. Text Label
            if (elem.type === 'text') {
              return (
                <div
                  key={elem.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedId(elem.id);
                  }}
                  onPointerDown={(e) => beginDrag(e, elem)}
                  style={{
                    transform: `translate(${elem.x}px, ${elem.y}px)`,
                    color: elem.color || '#292323',
                    outline: isSelected ? '2px dashed #7F1D3F' : undefined,
                  }}
                  className="absolute font-headline font-bold text-base pointer-events-auto cursor-grab px-2 py-1 rounded whitespace-pre-wrap leading-snug"
                >
                  {elem.text}
                </div>
              );
            }

            return null;
          })}

          {/* Live Collaborators Remote Cursors */}
          {showCursors &&
            Object.entries(remoteCursors).map(([sId, c]) => (
              <RemoteCursor
                key={sId}
                x={c.x}
                y={c.y}
                userName={c.userName}
                avatarColor={c.avatarColor}
              />
            ))}
        </div>
      </div>

      {/* FLOATING COLOR & STROKE PALETTE with Dark Charcoal Surface */}
      {!isViewOnly && (
        <ColorPicker
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-40"
          activeColor={activeColor}
          onChangeColor={setActiveColor}
          strokeWidth={strokeWidth}
          onChangeStrokeWidth={setStrokeWidth}
          isDashed={isDashed}
          onToggleDashed={setIsDashed}
        />
      )}

      {/* PRIMARY FLOATING WHITEBOARD TOOLBAR */}
      {!isViewOnly && (
        <CanvasToolbar
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40"
          activeTool={activeTool}
          onSelectTool={setActiveTool}
          selectedId={selectedId}
          onDeleteSelected={handleDeleteSelected}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onOpenBackground={() => setBackgroundOpen(true)}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      )}
    </div>
  );
}
