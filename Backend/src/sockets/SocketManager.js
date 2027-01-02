import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { Room } from '../models/Room.js';
import { BoardElement } from '../models/BoardElement.js';

const CURSOR_MIN_INTERVAL_MS = 35;
const MAX_DRAFT_POINTS = 4000;

function sanitizeDraftStroke(draft) {
  if (!draft || typeof draft !== 'object') return null;
  const id = typeof draft.id === 'string' ? draft.id.trim() : '';
  if (!id || id.length > 128) return null;
  if (draft.type && draft.type !== 'stroke') return null;
  if (!Array.isArray(draft.points) || draft.points.length === 0) return null;
  const points = [];
  for (const raw of draft.points) {
    if (!raw || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) continue;
    const point = { x: raw.x, y: raw.y };
    if (Number.isFinite(raw.pressure)) {
      point.pressure = Math.max(0, Math.min(1, raw.pressure));
    }
    points.push(point);
  }
  if (!points.length) return null;
  const trimmed = points.length > MAX_DRAFT_POINTS ? points.slice(-MAX_DRAFT_POINTS) : points;
  const rawWidth = Number(draft.width);
  return {
    id,
    type: 'stroke',
    color:
      typeof draft.color === 'string' && draft.color && draft.color.length <= 40
        ? draft.color
        : '#7F1D3F',
    width: Number.isFinite(rawWidth) ? Math.max(0.5, Math.min(64, rawWidth)) : 3,
    dashed: Boolean(draft.dashed),
    points: trimmed,
  };
}

function hasValidStrokePoints(data) {
  if (!data || typeof data !== 'object') return false;
  const points = Array.isArray(data.points)
    ? data.points
    : Array.isArray(data.data?.points)
      ? data.data.points
      : null;
  if (!points || points.length < 2) return false;
  return points.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

function isValidElementCreate(elId, elType, elData) {
  if (elId === undefined || elId === null || String(elId).trim() === '') return false;
  if (String(elId).length > 200) return false;
  if (typeof elType !== 'string' || !elType.trim()) return false;
  if (elData !== undefined && elData !== null && typeof elData !== 'object') return false;
  if (elType === 'stroke' && !hasValidStrokePoints(elData)) return false;
  return true;
}

function isValidElementUpdate(elId, element, data) {
  if (elId === undefined || elId === null || String(elId).trim() === '') return false;
  if (String(elId).length > 200) return false;
  const payload = element && typeof element === 'object' ? element : data;
  if (!payload || typeof payload !== 'object') return false;
  if (payload.type === 'stroke' || element?.type === 'stroke') {
    if (!hasValidStrokePoints(payload)) return false;
  }
  return true;
}

export const initializeSocketIO = (io) => {
  /**
   * Socket.IO Authentication Middleware
   * Verifies JWT on handshake. Rejects connection if token is missing or invalid.
   */
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }

    try {
      const decoded = jwt.verify(token, config.jwtSecret);
      socket.user = decoded;
      socket.boardRoles = new Map();
      next();
    } catch {
      return next(new Error('Invalid token'));
    }
  });

  // Track active users per board room: boardId -> Map(socketId, userInfo)
  const boardUsers = new Map();

  io.on('connection', (socket) => {
    // Capture the socket ID while connected; Socket.IO can clear connectionId during disconnect.
    const connectionId = socket.id;
    // Per-socket cursor throttle state. Only the newest position is kept
    // while the minimum interval is active, so no move is lost.
    let lastCursorAt = 0;
    let lastCursorKey = '';
    let pendingCursor = null;
    let cursorTimer = null;

    const clearCursorState = () => {
      if (cursorTimer) {
        clearTimeout(cursorTimer);
        cursorTimer = null;
      }
      pendingCursor = null;
      lastCursorKey = '';
      lastCursorAt = 0;
    };

    const flushPendingCursor = () => {
      cursorTimer = null;
      if (!pendingCursor) return;
      const next = pendingCursor;
      pendingCursor = null;
      const key = `${next.boardId}:${next.x}:${next.y}`;
      if (key === lastCursorKey) return;
      lastCursorKey = key;
      lastCursorAt = Date.now();
      const { boardId: bId, ...cursor } = next;
      socket.to(bId).emit('cursor_moved', cursor);
    };

    const removeFromBoard = (boardId) => {
      const targetBoardId = boardId?.toString();
      if (!targetBoardId || !boardUsers.has(targetBoardId)) return;
      const room = boardUsers.get(targetBoardId);
      if (!room.has(connectionId)) return;
      room.delete(connectionId);
      const remaining = Array.from(room.values());
      socket.leave(targetBoardId);
      io.to(targetBoardId).emit('user_left', {
        socketId: connectionId,
        userId: socket.user?.id || socket.user?._id,
      });
      io.to(targetBoardId).emit('active_users_changed', remaining);
      if (room.size === 0) {
        boardUsers.delete(targetBoardId);
      }
    };

    /**
     * join_board event:
     * Validates access with Room.getRole in DB, setting socket-level role
     * rather than trusting client-supplied role.
     */
    socket.on('join_board', async (data, callback) => {
      try {
        const { boardId, userName, avatarColor } = data || {};
        if (!boardId) {
          if (callback) callback({ success: false, message: 'Board ID is required' });
          return;
        }

        let board = null;
        if (mongoose.isValidObjectId(boardId)) {
          board = await Room.findById(boardId);
        } else if (typeof boardId === 'string' && boardId.length === 6) {
          board = await Room.findOne({ roomCode: boardId.toUpperCase() });
        }

        if (!board) {
          if (callback) callback({ success: false, message: 'Board not found' });
          return;
        }

        const userId = socket.user?.id || socket.user?._id;
        const verifiedRole = board.getUserRole(userId);

        // Deny access if user has no permissions (e.g. non-member on private board)
        if (!verifiedRole) {
          if (callback) callback({ success: false, message: 'Access denied: insufficient board permissions' });
          return;
        }

        const bIdStr = board._id.toString();

        // A socket can belong to only one active board room at a time.
        if (socket.currentBoardId && socket.currentBoardId !== bIdStr) {
          clearCursorState();
          socket.boardRoles?.delete(socket.currentBoardId);
          removeFromBoard(socket.currentBoardId);
        }

        socket.currentBoardId = bIdStr;
        socket.userRole = verifiedRole;
        socket.boardRoles.set(bIdStr, verifiedRole);

        socket.join(bIdStr);

        const activeUser = {
          socketId: connectionId,
          id: userId,
          name: userName || socket.user.name || 'Collaborator',
          avatarColor: avatarColor || socket.user.avatarColor || '#7F1D3F',
          role: verifiedRole, // Server-enforced role, never spoofed
        };

        if (!boardUsers.has(bIdStr)) {
          boardUsers.set(bIdStr, new Map());
        }
        boardUsers.get(bIdStr).set(connectionId, activeUser);

        const allActive = Array.from(boardUsers.get(bIdStr).values());

        // Notify other collaborators
        socket.to(bIdStr).emit('user_joined', activeUser);
        socket.to(bIdStr).emit('active_users_changed', allActive);

        // Hydrate saved elements so reopening or joining a board shows its content.
        let elements = [];
        try {
          elements = await BoardElement.find({ boardId: board._id, isDeleted: false }).sort({
            zIndex: 1,
            createdAt: 1,
          });
        } catch {
          elements = [];
        }

        if (callback) {
          callback({
            success: true,
            board,
            elements,
            activeUsers: allActive,
            currentUser: activeUser,
            userRole: verifiedRole,
          });
        }
      } catch (err) {
        console.error('Error in socket join_board:', err);
        if (callback) callback({ success: false, message: 'Internal error joining board' });
      }
    });

    /**
     * cursor_move event:
     * Broadcasts cursor position to peers. Rapid updates are rate-limited
     * per socket and only the newest position is kept.
     */
    socket.on('cursor_move', (payload) => {
      const { boardId, x, y } = payload || {};
      const bId = (boardId || socket.currentBoardId)?.toString();
      if (!bId) return;
      // Must have joined this board with a verified role.
      if (!socket.boardRoles?.has(bId)) return;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      const activeUser = boardUsers.get(bId)?.get(connectionId);
      const data = {
        boardId: bId,
        socketId: connectionId,
        userId: socket.user?.id || socket.user?._id,
        userName: activeUser?.name || socket.user?.name || 'Collaborator',
        avatarColor: activeUser?.avatarColor || socket.user?.avatarColor || '#7F1D3F',
        x,
        y,
      };
      const key = `${bId}:${x}:${y}`;
      if (!cursorTimer && key === lastCursorKey) return;

      pendingCursor = data;
      const elapsed = Date.now() - lastCursorAt;
      if (elapsed >= CURSOR_MIN_INTERVAL_MS && !cursorTimer) {
        flushPendingCursor();
      } else if (!cursorTimer) {
        cursorTimer = setTimeout(flushPendingCursor, Math.max(1, CURSOR_MIN_INTERVAL_MS - elapsed));
      }
    });

    /**
     * element_draft / element_draft_end:
     * Ephemeral live drawing preview. Never persisted. Editors only.
     */
    socket.on('element_draft', (payload) => {
      const { boardId, draft } = payload || {};
      const bId = (boardId || socket.currentBoardId)?.toString();
      if (!bId) return;
      const role = socket.boardRoles?.get(bId);
      if (!role || role === 'viewer') return;
      const clean = sanitizeDraftStroke(draft || payload?.element);
      if (!clean) return;
      socket.to(bId).emit('element_draft', {
        boardId: bId,
        draft: clean,
        socketId: connectionId,
        userId: socket.user?.id || socket.user?._id,
      });
    });

    socket.on('element_draft_end', (payload) => {
      const { boardId, elementId, id } = payload || {};
      const bId = (boardId || socket.currentBoardId)?.toString();
      if (!bId) return;
      const role = socket.boardRoles?.get(bId);
      if (!role || role === 'viewer') return;
      const targetId = elementId ?? id;
      if (targetId === undefined || targetId === null || String(targetId).trim() === '') return;
      socket.to(bId).emit('element_draft_end', {
        boardId: bId,
        elementId: String(targetId),
        socketId: connectionId,
      });
    });

    /**
     * element_created event:
     * Enforces editor/owner role. Persists element in BoardElement collection and broadcasts.
     */
    socket.on('element_created', async (payload, callback) => {
      try {
        const { boardId, element, elementId, type, data, zIndex, opId } = payload || {};
        const bId = (boardId || socket.currentBoardId)?.toString();
        // Role is checked only for the exact board in this event (no fallback).
        const role = socket.boardRoles?.get(bId);

        if (!role || role === 'viewer') {
          const message = 'View-only permissions: cannot create elements on canvas';
          socket.emit('permission_denied', {
            message,
            action: 'element_created',
            boardId: bId,
            opId: opId || null,
          });
          if (typeof callback === 'function') {
            callback({ success: false, error: 'permission_denied', message });
          }
          return;
        }

        const elId = element?.id || element?.elementId || elementId;
        const elType = element?.type || type || 'stroke';
        // Store the full element so position, size and colour persist for every type
        // (including sticky notes, which keep text in data.text).
        const elData = element && typeof element === 'object' ? { ...element } : data || element || {};
        const elZIndex = element?.zIndex !== undefined ? element.zIndex : (zIndex || 0);

        if (!bId || !isValidElementCreate(elId, elType, elData)) {
          const message = 'Invalid element data';
          if (typeof callback === 'function') {
            callback({ success: false, error: 'invalid_payload', message });
          }
          return;
        }

        await BoardElement.findOneAndUpdate(
          { boardId: bId, elementId: elId },
          {
            $set: {
              boardId: bId,
              elementId: elId,
              type: elType,
              data: elData,
              zIndex: elZIndex,
              lastModifiedBy: socket.user?.id || socket.user?._id,
              isDeleted: false,
            },
            $setOnInsert: {
              createdBy: socket.user?.id || socket.user?._id,
            },
          },
          { upsert: true, new: true }
        );

        const broadcastElem =
          element && typeof element === 'object'
            ? { ...element, id: element.id || elId, elementId: element.elementId || elId }
            : {
                id: elId,
                elementId: elId,
                type: elType,
                data: elData,
                zIndex: elZIndex,
              };
        socket.to(bId).emit('element_created', broadcastElem);
        if (typeof callback === 'function') callback({ success: true, elementId: elId });
      } catch (err) {
        console.error('Error in socket element_created:', err);
        if (typeof callback === 'function') {
          callback({ success: false, error: 'server_error', message: 'Could not create element' });
        }
      }
    });

    /**
     * element_updated event:
     * Enforces editor/owner role. Updates element in BoardElement collection and broadcasts.
     */
    socket.on('element_updated', async (payload, callback) => {
      try {
        const { boardId, element, elementId, data, zIndex, opId } = payload || {};
        const bId = (boardId || socket.currentBoardId)?.toString();
        const role = socket.boardRoles?.get(bId);

        if (!role || role === 'viewer') {
          const message = 'View-only permissions: cannot update elements on canvas';
          socket.emit('permission_denied', {
            message,
            action: 'element_updated',
            boardId: bId,
            opId: opId || null,
          });
          if (typeof callback === 'function') {
            callback({ success: false, error: 'permission_denied', message });
          }
          return;
        }

        const elId = element?.id || element?.elementId || elementId;
        if (!bId || !isValidElementUpdate(elId, element, data)) {
          const message = 'Invalid element data';
          if (typeof callback === 'function') {
            callback({ success: false, error: 'invalid_payload', message });
          }
          return;
        }

        await BoardElement.findOneAndUpdate(
          { boardId: bId, elementId: elId },
          {
            $set: {
              ...(element?.type ? { type: element.type } : {}),
              data:
                element && typeof element === 'object'
                  ? { ...element }
                  : data || element || {},
              zIndex: element?.zIndex !== undefined ? element.zIndex : (zIndex || 0),
              lastModifiedBy: socket.user?.id || socket.user?._id,
            },
          }
        );

        const broadcastElem =
          element && typeof element === 'object'
            ? { ...element, id: element.id || elId, elementId: element.elementId || elId }
            : { id: elId, elementId: elId, data, zIndex };
        socket.to(bId).emit('element_updated', broadcastElem);
        if (typeof callback === 'function') callback({ success: true, elementId: elId });
      } catch (err) {
        console.error('Error in socket element_updated:', err);
        if (typeof callback === 'function') {
          callback({ success: false, error: 'server_error', message: 'Could not update element' });
        }
      }
    });

    /**
     * element_deleted event:
     * Enforces editor/owner role. Soft-deletes element in BoardElement collection.
     */
    socket.on('element_deleted', async (payload, callback) => {
      try {
        const { boardId, elementId, opId } = payload || {};
        const bId = (boardId || socket.currentBoardId)?.toString();
        const role = socket.boardRoles?.get(bId);

        if (!role || role === 'viewer') {
          const message = 'View-only permissions: cannot delete elements on canvas';
          socket.emit('permission_denied', {
            message,
            action: 'element_deleted',
            boardId: bId,
            opId: opId || null,
          });
          if (typeof callback === 'function') {
            callback({ success: false, error: 'permission_denied', message });
          }
          return;
        }

        if (!bId || elementId === undefined || elementId === null || String(elementId).trim() === '') {
          const message = 'Invalid element ID';
          if (typeof callback === 'function') {
            callback({ success: false, error: 'invalid_payload', message });
          }
          return;
        }

        await BoardElement.findOneAndUpdate(
          { boardId: bId, elementId },
          {
            $set: {
              isDeleted: true,
              lastModifiedBy: socket.user?.id || socket.user?._id,
            },
          }
        );

        socket.to(bId).emit('element_deleted', elementId);
        if (typeof callback === 'function') callback({ success: true });
      } catch (err) {
        console.error('Error in socket element_deleted:', err);
        if (typeof callback === 'function') {
          callback({ success: false, error: 'server_error', message: 'Could not delete element' });
        }
      }
    });

    /**
     * clear_board event:
     * Enforces editor/owner role. Soft-deletes all elements on board.
     */
    socket.on('clear_board', async (payload, callback) => {
      try {
        const { boardId, opId } = payload || {};
        const bId = (boardId || socket.currentBoardId)?.toString();
        const role = socket.boardRoles?.get(bId);

        if (!role || role === 'viewer') {
          const message = 'View-only permissions: cannot clear canvas';
          socket.emit('permission_denied', {
            message,
            action: 'clear_board',
            boardId: bId,
            opId: opId || null,
          });
          if (typeof callback === 'function') {
            callback({ success: false, error: 'permission_denied', message });
          }
          return;
        }

        if (bId) {
          await BoardElement.updateMany(
            { boardId: bId },
            {
              $set: {
                isDeleted: true,
                lastModifiedBy: socket.user?.id || socket.user?._id,
              },
            }
          );
        }

        socket.to(bId).emit('board_cleared');
        if (typeof callback === 'function') callback({ success: true });
      } catch (err) {
        console.error('Error in socket clear_board:', err);
        if (typeof callback === 'function') {
          callback({ success: false, error: 'server_error', message: 'Could not clear canvas' });
        }
      }
    });

    /**
     * Leave / Disconnect cleanup
     */
    const handleLeave = (bId) => {
      const targetBoardId = (bId || socket.currentBoardId)?.toString();
      if (!targetBoardId) return;
      clearCursorState();
      socket.boardRoles?.delete(targetBoardId);
      if (socket.currentBoardId === targetBoardId) {
        socket.currentBoardId = null;
        socket.userRole = null;
      }
      removeFromBoard(targetBoardId);
    };

    socket.on('leave_board', (data) => handleLeave(data?.boardId));
    socket.on('disconnect', () => {
      clearCursorState();
      const targetBoardId = socket.currentBoardId;
      if (targetBoardId) {
        socket.boardRoles?.delete(targetBoardId);
        removeFromBoard(targetBoardId);
      }
      socket.currentBoardId = null;
      socket.userRole = null;
    });
  });
};
