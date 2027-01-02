import mongoose from 'mongoose';
import { Room } from '../models/Room.js';
import { User } from '../models/User.js';
import { BoardElement } from '../models/BoardElement.js';
import { BoardHistory } from '../models/BoardHistory.js';
import { Invitation } from '../models/Invitation.js';
import {
  findUserById,
  findUserByEmail,
  createBoard as createMemoryBoard,
  getMemoryOwnedAndJoinedBoards,
  serializeMemoryBoard,
  getBoardByRoomCode,
  getMemoryUserRole,
  joinMemoryBoard,
  setMemoryBoardStar,
  updateMemoryBoard,
  addMemoryCollaborator,
  syncMemoryBoardElements,
  deleteMemoryBoard,
} from '../store/dataStore.js';

/**
 * Helper to normalize user ID from request
 */
const getUserId = (req) => {
  return req.user?.id || req.user?._id || null;
};

const isMongoConnected = () => mongoose.connection.readyState === 1;

// History limits and in-memory history store (used when MongoDB is offline).
const HISTORY_LIMIT = 100;

// Background helpers: keep colour and pattern in one small validated shape.
const BACKGROUND_PATTERNS = ['plain', 'dots', 'grid', 'lines'];
const BACKGROUND_GRID_MAP = { plain: 'none', dots: 'dots', grid: 'cross', lines: 'lines' };
const GRID_TO_PATTERN = {
  dots: 'dots',
  lines: 'lines',
  cross: 'grid',
  none: 'plain',
  major: 'lines',
  blank: 'plain',
};

const cleanHexColor = (value) => {
  if (typeof value !== 'string') return null;
  let hex = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
};

const boardBackground = (board) => {
  if (!board) return { type: 'solid', color: '#ffffff', pattern: 'plain' };
  const rawPattern = board.backgroundPattern;
  const pattern = BACKGROUND_PATTERNS.includes(rawPattern)
    ? rawPattern
    : GRID_TO_PATTERN[board.gridType] || 'plain';
  let type = board.backgroundType === 'pattern' ? 'pattern' : 'solid';
  if (pattern === 'plain') type = 'solid';
  else if (board.backgroundType === undefined && type === 'solid') type = 'pattern';
  return {
    type,
    color: cleanHexColor(board.backgroundColor) || '#ffffff',
    pattern: type === 'solid' ? 'plain' : pattern,
  };
};

/**
 * Parse a background request body (flat or nested) and validate it.
 * Returns { error } for bad input, or { type, color, pattern }.
 */
const parseBackgroundBody = (body, current) => {
  const source =
    body && typeof body.background === 'object' && body.background !== null
      ? body.background
      : body || {};
  const hasColor = source.color !== undefined || source.backgroundColor !== undefined;
  const hasPattern = source.pattern !== undefined || source.backgroundPattern !== undefined;
  const hasType = source.type !== undefined || source.backgroundType !== undefined;
  if (!hasColor && !hasPattern && !hasType) {
    return { error: 'Background colour or pattern is required' };
  }

  let color = current.color;
  if (hasColor) {
    const rawColor = source.color ?? source.backgroundColor;
    const cleaned = cleanHexColor(rawColor);
    if (!cleaned) return { error: 'Background colour must be a valid HEX colour' };
    color = cleaned;
  }

  let pattern = current.pattern;
  if (hasPattern) {
    const rawPattern = source.pattern ?? source.backgroundPattern;
    if (!BACKGROUND_PATTERNS.includes(rawPattern)) {
      return { error: 'Background pattern must be plain, dots, grid or lines' };
    }
    pattern = rawPattern;
  }

  let type;
  if (hasType) {
    const rawType = source.type ?? source.backgroundType;
    if (!['solid', 'pattern'].includes(rawType)) {
      return { error: 'Background type must be solid or pattern' };
    }
    type = rawType;
  } else {
    type = pattern === 'plain' ? 'solid' : 'pattern';
  }

  if (type === 'solid') pattern = 'plain';
  else if (pattern === 'plain') pattern = 'dots';

  return { type, color, pattern };
};
const MAX_PATCHES_PER_ENTRY = 1000;
const memoryHistories = new Map();
const memoryHistoryKey = (boardId, userId) => `${String(boardId)}:${String(userId)}`;

/**
 * POST /api/boards
 * createBoard: Takes title, grid, and default permission.
 * Generates the room code and sets the creator as immutable owner (FR-01).
 */
export const createBoard = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const {
      title,
      description,
      grid,
      gridType,
      gridStyle,
      defaultPermission,
      defaultRole,
      backgroundColor,
      backgroundType,
      backgroundPattern,
      isPublic,
      template,
    } = req.body;

    const chosenGrid = gridType || grid || gridStyle || 'dots';
    const validGridType = ['dots', 'lines', 'cross', 'none'].includes(chosenGrid)
      ? chosenGrid
      : 'dots';
    const requestedPattern = BACKGROUND_PATTERNS.includes(backgroundPattern)
      ? backgroundPattern
      : GRID_TO_PATTERN[validGridType] || 'plain';
    const validBgType = backgroundType === 'pattern' || backgroundType === 'solid'
      ? backgroundType
      : requestedPattern === 'plain'
        ? 'solid'
        : 'pattern';
    const validBgPattern = validBgType === 'solid' ? 'plain' : requestedPattern;
    const validBgColor = cleanHexColor(backgroundColor) || '#ffffff';

    const chosenRole = defaultRole || defaultPermission || 'editor';
    const validDefaultRole = ['editor', 'viewer'].includes(chosenRole)
      ? chosenRole
      : 'editor';

    // In-memory mode (MongoDB not connected)
    if (!isMongoConnected()) {
      const user = findUserById(userId);
      if (!user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const board = createMemoryBoard({
        title,
        description,
        isPublic: isPublic !== undefined ? Boolean(isPublic) : true,
        defaultRole: validDefaultRole,
        backgroundColor: validBgColor,
        backgroundType: validBgType,
        backgroundPattern: validBgPattern,
        gridType: validGridType,
        template: template || 'blank',
        user,
      });
      return res.status(201).json({
        success: true,
        board: serializeMemoryBoard(board, userId),
      });
    }

    const roomCode = await Room.generateUniqueRoomCode();

    const room = new Room({
      title: (title && title.trim()) || 'Untitled Whiteboard',
      description: (description && description.trim()) || '',
      roomCode,
      owner: userId,
      members: [],
      isPublic: isPublic !== undefined ? Boolean(isPublic) : true,
      defaultRole: validDefaultRole,
      backgroundColor: validBgColor,
      backgroundType: validBgType,
      backgroundPattern: validBgPattern,
      gridType: validGridType,
      template: template || 'blank',
      isStarred: false,
    });

    await room.save();
    await room.populate('owner', 'name email avatarColor');

    return res.status(201).json({
      success: true,
      board: room,
    });
  } catch (error) {
    console.error('Error in createBoard controller:', error);
    return res.status(500).json({ error: 'Failed to create whiteboard' });
  }
};

/**
 * GET /api/boards
 * getUserBoards: Returns boards the user owns vs. boards explicitly shared with them,
 * with owner and members populated (dashboard tabs "My Whiteboards" and "Shared with Me", FR-10).
 * isStarred is computed per user.
 */
export const getUserBoards = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!isMongoConnected()) {
      const { owned, joined } = getMemoryOwnedAndJoinedBoards(userId);
      return res.json({
        success: true,
        owned,
        joined,
        boards: [...owned, ...joined],
      });
    }

    const owned = await Room.find({ owner: userId })
      .populate('owner', 'name email avatarColor')
      .populate('members.user', 'name email avatarColor')
      .sort({ updatedAt: -1 });

    const joined = await Room.find({
      'members.user': userId,
      owner: { $ne: userId },
    })
      .populate('owner', 'name email avatarColor')
      .populate('members.user', 'name email avatarColor')
      .sort({ updatedAt: -1 });

    const userDoc = await User.findById(userId).select('starredBoards');
    const starredIds = new Set((userDoc?.starredBoards || []).map((id) => id.toString()));
    const normalizedUserId = userId.toString();
    const memberRole = (board) => {
      const member = (board.members || []).find((m) => {
        const memberId = m.user?._id ? m.user._id.toString() : m.user?.toString();
        return memberId === normalizedUserId;
      });
      return member?.role || 'viewer';
    };
    const formatBoard = (board, role) => {
      const obj =
        typeof board.toObject === 'function' ? board.toObject({ virtuals: true }) : { ...board };
      obj.isStarred = starredIds.has(obj._id.toString());
      obj.role = role;
      return obj;
    };
    const ownedBoards = owned.map((board) => formatBoard(board, 'owner'));
    const joinedBoards = joined.map((board) => formatBoard(board, memberRole(board)));

    return res.json({
      success: true,
      owned: ownedBoards,
      joined: joinedBoards,
      boards: [...ownedBoards, ...joinedBoards],
    });
  } catch (error) {
    console.error('Error in getUserBoards controller:', error);
    return res.status(500).json({ error: 'Failed to retrieve boards' });
  }
};

/**
 * POST /api/boards/join
 * joinBoardByCode: Adds the user as a member with defaultRole on first join only (no duplicates).
 * Returns the boardId (FR-02, AC-01).
 */
export const joinBoardByCode = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required to join board' });
    }

    const { code, roomCode } = req.body;
    const lookupCode = (code || roomCode)?.trim()?.toUpperCase();

    if (!lookupCode) {
      return res.status(400).json({ error: 'Room code is required' });
    }

    // In-memory mode
    if (!isMongoConnected()) {
      const user = findUserById(userId);
      if (!user) return res.status(401).json({ error: 'Authentication required to join board' });
      const board = getBoardByRoomCode(lookupCode);
      if (!board) {
        return res.status(404).json({ error: 'Whiteboard not found with the provided code' });
      }
      const existingRole = getMemoryUserRole(board, user.id);
      if (!existingRole && board.isPublic === false) {
        return res.status(403).json({
          error: 'This board is private. Ask the board owner to send you an email invitation.',
          code: 'PRIVATE_BOARD',
        });
      }
      const role = joinMemoryBoard(board, user);
      return res.json({
        success: true,
        boardId: board.id,
        role,
        board: serializeMemoryBoard(board, userId),
      });
    }

    const board = await Room.findOne({ roomCode: lookupCode });
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found with the provided code' });
    }

    const normalizedUserId = userId.toString();
    const normalizedOwnerId = board.owner.toString();

    // Owner is already superuser
    if (normalizedOwnerId === normalizedUserId) {
      const userDoc = await User.findById(userId).select('starredBoards');
      board.isStarred = (userDoc?.starredBoards || []).some(
        (id) => id.toString() === board._id.toString()
      );
      return res.json({
        success: true,
        boardId: board._id,
        role: 'owner',
        board,
      });
    }

    // Check if user is already a member
    const existingMember = board.members.find(
      (m) => (m.user?._id ? m.user._id.toString() : m.user?.toString()) === normalizedUserId
    );

    // Private boards do not grant membership from a room code alone.
    // Existing members and the owner can still open the board with the code.
    if (!existingMember && board.isPublic === false) {
      return res.status(403).json({
        error: 'This board is private. Ask the board owner to send you an email invitation.',
        code: 'PRIVATE_BOARD',
      });
    }

    let assignedRole = board.defaultRole;

    if (!existingMember) {
      // Add member with defaultRole on first join only (no duplicates)
      board.members.push({
        user: userId,
        role: board.defaultRole,
        joinedAt: new Date(),
      });
      await board.save();
    } else {
      assignedRole = existingMember.role;
    }

    await board.populate('owner', 'name email avatarColor');
    await board.populate('members.user', 'name email avatarColor');

    const userDoc = await User.findById(userId).select('starredBoards');
    board.isStarred = (userDoc?.starredBoards || []).some(
      (id) => id.toString() === board._id.toString()
    );

    return res.json({
      success: true,
      boardId: board._id,
      role: assignedRole,
      board,
    });
  } catch (error) {
    console.error('Error in joinBoardByCode controller:', error);
    return res.status(500).json({ error: 'Failed to join whiteboard' });
  }
};

/**
 * GET /api/boards/:id or GET /api/boards/code/:code or GET /api/boards/room/:code
 * getBoardDetails: Hydration: returns the board plus BoardElement.find({ boardId, isDeleted:false })
 * sorted by zIndex, then createdAt (FR-08, AC-05).
 */
export const getBoardDetails = async (req, res) => {
  try {
    const userId = getUserId(req);

    // In-memory mode: requireBoardAccess already loaded the board and role.
    if (!isMongoConnected()) {
      const board = req.board;
      if (!board) {
        return res.status(404).json({ error: 'Whiteboard not found' });
      }
      const serialized = serializeMemoryBoard(board, userId);
      return res.json({
        success: true,
        board: serialized,
        elements: serialized.elements,
        userRole: req.userRole,
      });
    }

    let board = req.board;

    if (!board) {
      const { id, code, roomCode } = req.params;
      const lookupCode = code || roomCode;

      if (lookupCode) {
        board = await Room.findOne({ roomCode: lookupCode.toUpperCase() });
      } else if (id) {
        if (mongoose.isValidObjectId(id)) {
          board = await Room.findById(id);
        } else if (typeof id === 'string' && id.length === 6) {
          board = await Room.findOne({ roomCode: id.toUpperCase() });
        }
      }

      if (!board) {
        return res.status(404).json({ error: 'Whiteboard not found' });
      }

      const userRole = board.getUserRole(userId);
      if (!userRole) {
        return res.status(403).json({ error: 'Access denied: insufficient board permissions' });
      }
      req.userRole = userRole;
    }

    // Populate owner and members if needed
    if (!board.populated('owner')) {
      await board.populate('owner', 'name email avatarColor');
    }
    if (!board.populated('members.user')) {
      await board.populate('members.user', 'name email avatarColor');
    }

    // Personal star status for the current user
    const userDoc = await User.findById(userId).select('starredBoards');
    board.isStarred = (userDoc?.starredBoards || []).some(
      (id) => id.toString() === board._id.toString()
    );

    // Elements hydration sorted by zIndex asc, then createdAt asc
    const elements = await BoardElement.find({
      boardId: board._id,
      isDeleted: false,
    }).sort({ zIndex: 1, createdAt: 1 });

    return res.json({
      success: true,
      board,
      elements,
      userRole: req.userRole || board.getUserRole(userId),
    });
  } catch (error) {
    console.error('Error in getBoardDetails controller:', error);
    return res.status(500).json({ error: 'Failed to load whiteboard details' });
  }
};

/**
 * PATCH /api/boards/:id/members
 * updateMemberRole: Owner only. Changes a member's editor/viewer role (FR-03).
 */
export const updateMemberRole = async (req, res) => {
  try {
    const board = req.board || (await Room.findById(req.params.id));
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const currentUserId = getUserId(req);
    const normalizedOwnerId = board.owner?._id
      ? board.owner._id.toString()
      : board.owner?.toString();

    if (!currentUserId || normalizedOwnerId !== currentUserId.toString()) {
      return res.status(403).json({ error: 'Access denied: owner permissions required' });
    }

    const { memberId, userId, role } = req.body;
    const targetUserId = (memberId || userId)?.toString();

    if (!targetUserId) {
      return res.status(400).json({ error: 'Member user ID is required' });
    }

    if (!['editor', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'Role must be either "editor" or "viewer"' });
    }

    if (!isMongoConnected()) {
      const member = (board.members || []).find(
        (m) => (m.user?._id || m.user || '').toString() === targetUserId
      );
      if (!member) {
        return res.status(404).json({ error: 'Member not found on this whiteboard' });
      }
      member.role = role;
      return res.json({
        success: true,
        board: serializeMemoryBoard(board, currentUserId),
        updatedMember: member,
      });
    }

    const member = board.members.find(
      (m) => (m.user?._id ? m.user._id.toString() : m.user?.toString()) === targetUserId
    );

    if (!member) {
      return res.status(404).json({ error: 'Member not found on this whiteboard' });
    }

    member.role = role;
    await board.save();
    await board.populate('members.user', 'name email avatarColor');

    return res.json({
      success: true,
      board,
      updatedMember: member,
    });
  } catch (error) {
    console.error('Error in updateMemberRole controller:', error);
    return res.status(500).json({ error: 'Failed to update member role' });
  }
};

/**
 * PATCH or PUT /api/boards/:id
 * updateBoardSettings: Owner/Editor. Updates title, description, background colour, and grid type.
 * isStarred is stored per user, not on the board.
 */
export const updateBoardSettings = async (req, res) => {
  try {
    const board = req.board || (await Room.findById(req.params.id));
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const userId = getUserId(req);
    const {
      title,
      description,
      isStarred,
      backgroundColor,
      backgroundType,
      backgroundPattern,
      gridType,
      gridStyle,
      isPublic,
      defaultRole,
    } = req.body;

    // In-memory mode
    if (!isMongoConnected()) {
      if (isStarred !== undefined) {
        setMemoryBoardStar(board, userId, Boolean(isStarred));
      }
      updateMemoryBoard(board, {
        title,
        description,
        backgroundColor: cleanHexColor(backgroundColor) || backgroundColor,
        backgroundType,
        backgroundPattern,
        gridType: gridType || gridStyle,
        isPublic,
        defaultRole,
      });
      return res.json({
        success: true,
        board: serializeMemoryBoard(board, userId),
      });
    }

    // Personal star update
    if (isStarred !== undefined) {
      const next = Boolean(isStarred);
      await User.findByIdAndUpdate(
        userId,
        next
          ? { $addToSet: { starredBoards: board._id } }
          : { $pull: { starredBoards: board._id } }
      );
    }

    if (title !== undefined && typeof title === 'string') {
      board.title = title.trim() || board.title;
    }

    if (description !== undefined && typeof description === 'string') {
      board.description = description.trim();
    }

    if (backgroundColor !== undefined && typeof backgroundColor === 'string') {
      board.backgroundColor = cleanHexColor(backgroundColor) || board.backgroundColor;
    }
    if (['solid', 'pattern'].includes(backgroundType)) {
      board.backgroundType = backgroundType;
    }
    if (BACKGROUND_PATTERNS.includes(backgroundPattern)) {
      board.backgroundPattern = backgroundPattern;
      board.gridType = BACKGROUND_GRID_MAP[backgroundPattern];
    }

    const chosenGrid = gridType || gridStyle;
    if (chosenGrid && ['dots', 'lines', 'cross', 'none'].includes(chosenGrid)) {
      board.gridType = chosenGrid;
    }

    if (isPublic !== undefined) {
      board.isPublic = Boolean(isPublic);
    }

    if (defaultRole && ['editor', 'viewer'].includes(defaultRole)) {
      board.defaultRole = defaultRole;
    }

    await board.save();
    await board.populate('owner', 'name email avatarColor');
    await board.populate('members.user', 'name email avatarColor');

    const userDoc = await User.findById(userId).select('starredBoards');
    board.isStarred = (userDoc?.starredBoards || []).some(
      (id) => id.toString() === board._id.toString()
    );

    return res.json({
      success: true,
      board,
    });
  } catch (error) {
    console.error('Error in updateBoardSettings controller:', error);
    return res.status(500).json({ error: 'Failed to update board settings' });
  }
};

/**
 * PATCH /api/boards/:id/background
 * Editor/owner only. Saves the background type, colour and pattern on the
 * board and broadcasts the change to every collaborator in the room.
 */
export const updateBoardBackground = async (req, res) => {
  try {
    const board = req.board;
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const userId = getUserId(req);
    const role =
      req.userRole || (isMongoConnected() ? board.getUserRole(userId) : null);
    if (!role || role === 'viewer') {
      return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
    }

    const current = boardBackground(board);
    const parsed = parseBackgroundBody(req.body, current);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const background = {
      type: parsed.type,
      color: parsed.color,
      pattern: parsed.pattern,
    };
    const sourceClientId =
      typeof req.body?.sourceClientId === 'string'
        ? req.body.sourceClientId.slice(0, 120)
        : null;
    const io = typeof req.app?.get === 'function' ? req.app.get('io') : null;

    if (!isMongoConnected()) {
      updateMemoryBoard(board, {
        backgroundColor: background.color,
        backgroundType: background.type,
        backgroundPattern: background.pattern,
        gridType: BACKGROUND_GRID_MAP[background.pattern],
      });
      const boardId = board.id;
      if (io) {
        io.to(boardId).emit('board_background', {
          boardId,
          background,
          sourceClientId,
          updatedBy: userId,
        });
      }
      return res.json({ success: true, boardId, background });
    }

    board.backgroundColor = background.color;
    board.backgroundType = background.type;
    board.backgroundPattern = background.pattern;
    board.gridType = BACKGROUND_GRID_MAP[background.pattern];
    await board.save();

    const boardIdStr = board._id.toString();
    if (io) {
      io.to(boardIdStr).emit('board_background', {
        boardId: boardIdStr,
        background,
        sourceClientId,
        updatedBy: userId,
      });
    }

    return res.json({ success: true, boardId: boardIdStr, background });
  } catch (error) {
    console.error('Error in updateBoardBackground controller:', error);
    return res.status(500).json({ error: 'Failed to update background' });
  }
};

/**
 * PATCH /api/boards/:id/star
 * starBoard: Any board member (owner, editor, viewer) can star/unstar for themselves.
 * Starring is stored on the user, so it never affects other users.
 */
export const starBoard = async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const board = req.board;
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const { isStarred } = req.body || {};

    if (!isMongoConnected()) {
      const user = findUserById(userId);
      if (!user) return res.status(401).json({ error: 'Authentication required' });
      const currently = Array.isArray(user.starredBoards) && user.starredBoards.includes(board.id);
      const next = isStarred === undefined ? !currently : Boolean(isStarred);
      setMemoryBoardStar(board, userId, next);
      return res.json({
        success: true,
        board: serializeMemoryBoard(board, userId),
      });
    }

    const userDoc = await User.findById(userId).select('starredBoards');
    if (!userDoc) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const currently = (userDoc.starredBoards || []).some(
      (id) => id.toString() === board._id.toString()
    );
    const next = isStarred === undefined ? !currently : Boolean(isStarred);

    await User.findByIdAndUpdate(
      userId,
      next
        ? { $addToSet: { starredBoards: board._id } }
        : { $pull: { starredBoards: board._id } }
    );

    await board.populate('owner', 'name email avatarColor');
    await board.populate('members.user', 'name email avatarColor');
    board.isStarred = next;

    return res.json({
      success: true,
      board,
    });
  } catch (error) {
    console.error('Error in starBoard controller:', error);
    return res.status(500).json({ error: 'Failed to update star' });
  }
};

/**
 * POST /api/boards/:id/collaborators
 * addCollaborator: Owner/Editor adds an existing registered user by email.
 */
export const addCollaborator = async (req, res) => {
  try {
    const board = req.board || (await Room.findById(req.params.id));
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const { email, role = 'editor' } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Collaborator email is required' });
    }

    const normalizedRole = ['editor', 'viewer'].includes(role) ? role : 'editor';
    const targetEmail = email.toLowerCase().trim();
    const currentUserId = getUserId(req);

    // In-memory mode
    if (!isMongoConnected()) {
      const targetUser = findUserByEmail(targetEmail);
      if (!targetUser) {
        return res.status(404).json({
          error: 'No Boardly account found for this email. They must sign up first.',
        });
      }
      addMemoryCollaborator(board, targetUser, normalizedRole);
      return res.json({
        success: true,
        board: serializeMemoryBoard(board, currentUserId),
      });
    }

    // Only existing registered users can be added. Do not create placeholder accounts.
    const targetUser = await User.findOne({ email: targetEmail });
    if (!targetUser) {
      return res.status(404).json({
        error: 'No Boardly account found for this email. They must sign up first.',
      });
    }

    const targetUserId = targetUser._id.toString();
    const existingMember = board.members.find(
      (m) => (m.user?._id ? m.user._id.toString() : m.user?.toString()) === targetUserId
    );

    if (existingMember) {
      existingMember.role = normalizedRole;
    } else {
      board.members.push({
        user: targetUser._id,
        role: normalizedRole,
        joinedAt: new Date(),
      });
    }

    await board.save();
    await board.populate('owner', 'name email avatarColor');
    await board.populate('members.user', 'name email avatarColor');

    const userDoc = await User.findById(currentUserId).select('starredBoards');
    board.isStarred = (userDoc?.starredBoards || []).some(
      (id) => id.toString() === board._id.toString()
    );

    return res.json({
      success: true,
      board,
    });
  } catch (error) {
    console.error('Error in addCollaborator controller:', error);
    return res.status(500).json({ error: 'Failed to add collaborator' });
  }
};

/**
 * POST /api/boards/:id/elements
 * syncElements: Batch upserts elements for board synchronization.
 */
export const syncElements = async (req, res) => {
  try {
    const board = req.board || (await Room.findById(req.params.id));
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const currentUserId = getUserId(req);
    const { elements } = req.body;
    if (!Array.isArray(elements)) {
      return res.status(400).json({ error: 'Elements array is required' });
    }

    if (!isMongoConnected()) {
      const updatedElements = syncMemoryBoardElements(board, elements, currentUserId);
      return res.json({
        success: true,
        elements: updatedElements,
      });
    }

    const ops = elements.map((elem, idx) => {
      // Keep the full element (position, size, colour, text) for every element type.
      const hasGeometry =
        elem.x !== undefined ||
        elem.y !== undefined ||
        elem.points ||
        elem.radius !== undefined ||
        elem.width !== undefined ||
        elem.height !== undefined ||
        elem.type === 'curve';
      return {
      updateOne: {
        filter: { boardId: board._id, elementId: elem.id || elem.elementId || `el_${idx}` },
        update: {
          $set: {
            boardId: board._id,
            elementId: elem.id || elem.elementId || `el_${idx}`,
            type: elem.type || 'stroke',
            data: hasGeometry ? elem : elem.data || elem,
            zIndex: elem.zIndex || idx,
            lastModifiedBy: currentUserId,
            isDeleted: Boolean(elem.isDeleted),
          },
          $setOnInsert: {
            createdBy: currentUserId,
          },
        },
        upsert: true,
      },
      };
    });

    if (ops.length > 0) {
      await BoardElement.bulkWrite(ops);
    }

    const updatedElements = await BoardElement.find({
      boardId: board._id,
      isDeleted: false,
    }).sort({ zIndex: 1, createdAt: 1 });

    return res.json({
      success: true,
      elements: updatedElements,
    });
  } catch (error) {
    console.error('Error in syncElements controller:', error);
    return res.status(500).json({ error: 'Failed to sync elements' });
  }
};

/**
 * POST /api/boards/:id/elements/apply
 * applyElementChanges: Editor/owner only. Applies a small set of element
 * upserts and soft-deletes (used by Undo/Redo and history restore), persists
 * them and broadcasts the same change to every collaborator in the room.
 */
const ALLOWED_ELEMENT_TYPES = new Set([
  'stroke',
  'rect',
  'rectangle',
  'circle',
  'line',
  'arrow',
  'curve',
  'text',
  'sticky',
  'system-node',
]);

const cleanElementChange = (el, idx) => {
  if (!el || typeof el !== 'object' || Array.isArray(el)) return null;
  const elementId = String(el.id || el.elementId || '').trim().slice(0, 200);
  if (!elementId) return null;
  const type = ALLOWED_ELEMENT_TYPES.has(el.type) ? el.type : 'rect';
  let data;
  try {
    data = JSON.parse(JSON.stringify(el));
  } catch {
    return null;
  }
  data.id = elementId;
  data.type = type;
  delete data.elementId;
  const zIndex = Number(el.zIndex);
  return {
    elementId,
    type,
    data,
    zIndex: Number.isFinite(zIndex) ? zIndex : idx,
  };
};

export const applyElementChanges = async (req, res) => {
  try {
    const board = req.board;
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const userId = getUserId(req);
    const role =
      req.userRole || (isMongoConnected() ? board.getUserRole(userId) : null);
    if (!role || role === 'viewer') {
      return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
    }

    const body = req.body || {};
    if (
      (body.upserts !== undefined && !Array.isArray(body.upserts)) ||
      (body.deletes !== undefined && !Array.isArray(body.deletes))
    ) {
      return res.status(400).json({ error: 'upserts and deletes must be arrays' });
    }

    const upserts = (Array.isArray(body.upserts) ? body.upserts : [])
      .slice(0, 2000)
      .map(cleanElementChange)
      .filter(Boolean);
    const seenDeletes = new Set();
    const deletes = [];
    (Array.isArray(body.deletes) ? body.deletes : []).forEach((raw) => {
      const id = String(raw || '').trim();
      if (!id || seenDeletes.has(id) || deletes.length >= 5000) return;
      seenDeletes.add(id);
      deletes.push(id);
    });
    const sourceClientId =
      typeof body.sourceClientId === 'string' ? body.sourceClientId.slice(0, 120) : null;
    const io = typeof req.app?.get === 'function' ? req.app.get('io') : null;

    // ── In-memory mode ───────────────────────────────────────────────────────
    if (!isMongoConnected()) {
      if (!Array.isArray(board.elements)) board.elements = [];
      if (deletes.length) {
        board.elements.forEach((e) => {
          const eid = e.elementId || e.id;
          if (seenDeletes.has(String(eid))) {
            e.isDeleted = true;
            e.lastModifiedBy = userId;
          }
        });
      }
      upserts.forEach((u) => {
        const existing = board.elements.find(
          (e) => String(e.elementId || e.id) === u.elementId
        );
        const record = {
          id: u.elementId,
          elementId: u.elementId,
          type: u.type,
          data: u.data,
          zIndex: u.zIndex,
          lastModifiedBy: userId,
          isDeleted: false,
        };
        if (existing) {
          Object.assign(existing, record);
        } else {
          board.elements.push({ ...record, createdBy: userId });
        }
      });
      board.updatedAt = new Date().toISOString();

      const payload = {
        boardId: board.id,
        upserts: upserts.map((u) => u.data),
        deletes,
        sourceClientId,
      };
      if (io) io.to(board.id).emit('board_patched', payload);
      return res.json({ success: true, boardId: board.id, ...payload });
    }

    // ── MongoDB mode ─────────────────────────────────────────────────────────
    const boardIdStr = board._id.toString();

    if (deletes.length) {
      await BoardElement.updateMany(
        { boardId: board._id, elementId: { $in: deletes } },
        {
          $set: {
            isDeleted: true,
            lastModifiedBy: userId,
          },
        }
      );
    }

    if (upserts.length) {
      const ops = upserts.map((u) => ({
        updateOne: {
          filter: { boardId: board._id, elementId: u.elementId },
          update: {
            $set: {
              boardId: board._id,
              elementId: u.elementId,
              type: u.type,
              data: u.data,
              zIndex: u.zIndex,
              lastModifiedBy: userId,
              isDeleted: false,
            },
            $setOnInsert: {
              createdBy: userId,
            },
          },
          upsert: true,
        },
      }));
      await BoardElement.bulkWrite(ops);
    }

    const payload = {
      boardId: boardIdStr,
      upserts: upserts.map((u) => u.data),
      deletes,
      sourceClientId,
    };
    if (io) io.to(boardIdStr).emit('board_patched', payload);
    return res.json({ success: true, ...payload });
  } catch (error) {
    console.error('Error in applyElementChanges controller:', error);
    return res.status(500).json({ error: 'Failed to apply element changes' });
  }
};

/**
 * POST /api/boards/:id/history helpers
 * History is saved per board and per user. Each entry keeps its label,
 * timestamp and patch list, so undo/redo survives a refresh.
 */
const cleanHistoryValue = (value) => {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
};

const cleanHistoryEntry = (entry, idx) => {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const rawPatches = Array.isArray(entry.patches) ? entry.patches : [];
  const patches = [];
  for (const raw of rawPatches) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const id = String(raw.id || '').trim().slice(0, 200);
    if (!id) continue;
    const before = cleanHistoryValue(raw.before);
    const after = cleanHistoryValue(raw.after);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    patches.push({ id, before, after });
    if (patches.length >= MAX_PATCHES_PER_ENTRY) break;
  }
  if (!patches.length) return null;
  const timestamp = Number(entry.timestamp);
  return {
    id: String(entry.id || `h-${idx}-${Date.now()}`).trim().slice(0, 120),
    label: String(entry.label || 'Canvas change').trim().slice(0, 160) || 'Canvas change',
    timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now(),
    patches,
  };
};

const cleanHistoryStack = (stack) => {
  if (!Array.isArray(stack)) return [];
  const recent = stack.slice(-HISTORY_LIMIT * 2);
  return recent
    .map(cleanHistoryEntry)
    .filter(Boolean)
    .slice(-HISTORY_LIMIT);
};

/**
 * GET /api/boards/:id/history
 * Returns the signed-in user's undo and redo stacks for this board.
 */
export const getBoardHistory = async (req, res) => {
  try {
    const board = req.board;
    if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    if (!isMongoConnected()) {
      const saved = memoryHistories.get(memoryHistoryKey(board.id, userId)) || {
        undo: [],
        redo: [],
      };
      return res.json({ success: true, history: { undo: saved.undo, redo: saved.redo } });
    }

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const doc = await BoardHistory.findOne({ boardId: board._id, userId }).lean();
    return res.json({
      success: true,
      history: {
        undo: Array.isArray(doc?.undo) ? doc.undo : [],
        redo: Array.isArray(doc?.redo) ? doc.redo : [],
      },
    });
  } catch (error) {
    console.error('Error in getBoardHistory controller:', error);
    return res.status(500).json({ error: 'Failed to load history' });
  }
};

/**
 * PUT /api/boards/:id/history
 * Editor/owner only. Saves the signed-in user's undo and redo stacks.
 * Viewers cannot change history. Other users' history is not touched.
 */
export const updateBoardHistory = async (req, res) => {
  try {
    const board = req.board;
    if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const role =
      req.userRole || (isMongoConnected() ? board.getUserRole(userId) : null);
    if (!role || role === 'viewer') {
      return res.status(403).json({ error: 'Access denied: editor or owner permissions required' });
    }

    const body = req.body || {};
    if (!Array.isArray(body.undo) || !Array.isArray(body.redo)) {
      return res.status(400).json({ error: 'undo and redo must be arrays' });
    }

    const undo = cleanHistoryStack(body.undo);
    const redo = cleanHistoryStack(body.redo);
    const history = { undo, redo };

    if (!isMongoConnected()) {
      memoryHistories.set(memoryHistoryKey(board.id, userId), history);
      return res.json({ success: true, history });
    }

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const filter = { boardId: board._id, userId };
    try {
      await BoardHistory.findOneAndUpdate(
        filter,
        { $set: { undo, redo } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } catch (err) {
      // Two saves from the same user can race on the unique index. Update again.
      if (err?.code === 11000) {
        await BoardHistory.updateOne(filter, { $set: { undo, redo } });
      } else {
        throw err;
      }
    }

    return res.json({ success: true, history });
  } catch (error) {
    console.error('Error in updateBoardHistory controller:', error);
    return res.status(500).json({ error: 'Failed to save history' });
  }
};

/**
 * DELETE /api/boards/:id
 * deleteBoard: Owner only. Deletes the room and also deleteMany its elements.
 */
export const deleteBoard = async (req, res) => {
  try {
    const board = req.board || (await Room.findById(req.params.id));
    if (!board) {
      return res.status(404).json({ error: 'Whiteboard not found' });
    }

    const currentUserId = getUserId(req);
    const normalizedOwnerId = board.owner?._id
      ? board.owner._id.toString()
      : board.owner?.toString();

    if (!currentUserId || normalizedOwnerId !== currentUserId.toString()) {
      return res.status(403).json({ error: 'Access denied: owner permissions required' });
    }

    if (!isMongoConnected()) {
      const boardId = board.id;
      for (const key of Array.from(memoryHistories.keys())) {
        if (key.startsWith(`${String(boardId)}:`)) memoryHistories.delete(key);
      }
      deleteMemoryBoard(boardId);
      return res.json({
        success: true,
        message: 'Board and elements successfully deleted',
        boardId,
      });
    }

    // Cascade delete all elements and history associated with this room
    await BoardElement.deleteMany({ boardId: board._id });
    await BoardHistory.deleteMany({ boardId: board._id });
    await Invitation.deleteMany({ board: board._id });

    // Remove personal stars for this board from every user
    await User.updateMany(
      { starredBoards: board._id },
      { $pull: { starredBoards: board._id } }
    );

    // Delete the room document
    await Room.findByIdAndDelete(board._id);

    return res.json({
      success: true,
      message: 'Board and elements successfully deleted',
      boardId: board._id,
    });
  } catch (error) {
    console.error('Error in deleteBoard controller:', error);
    return res.status(500).json({ error: 'Failed to delete whiteboard' });
  }
};

export default {
  createBoard,
  getUserBoards,
  joinBoardByCode,
  getBoardDetails,
  updateMemberRole,
  updateBoardSettings,
  updateBoardBackground,
  starBoard,
  addCollaborator,
  syncElements,
  applyElementChanges,
  getBoardHistory,
  updateBoardHistory,
  deleteBoard,
};
