import { v4 as uuidv4 } from 'uuid';

// In-memory backing store used when MongoDB is not connected.
// It starts empty: every user gets an independent workspace.
export const memoryStore = {
  users: [],
  boards: [],
  // Personal / shared templates. Boardly system templates live in systemTemplates.
  templates: [],
  systemTemplates: [],
  invitations: [],
};

const ROOM_CODE_CHARACTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Helper methods
export function findUserById(id) {
  if (!id) return null;
  const normalized = id.toString();
  return memoryStore.users.find((u) => u.id === normalized);
}

export function findUserByEmail(email) {
  if (!email) return null;
  return memoryStore.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
}

export function createUser({ name, email, passwordHash, avatarColor = '#0f766e', role = 'Member' }) {
  const newUser = {
    id: `usr_${uuidv4().slice(0, 8)}`,
    name,
    email,
    passwordHash,
    avatarColor,
    role,
    starredBoards: [],
    starredTemplates: [],
    recentTemplates: [],
  };
  memoryStore.users.push(newUser);
  return newUser;
}

function generateRoomCode() {
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_CHARACTERS[Math.floor(Math.random() * ROOM_CODE_CHARACTERS.length)];
    }
  } while (memoryStore.boards.some((b) => b.roomCode === code));
  return code;
}

/**
 * Role for a user on a board. Owner or explicit member only.
 * Public boards do NOT grant access to other users.
 */
export function getMemoryUserRole(board, userId) {
  if (!board || !userId) return null;
  const uid = userId.toString();
  if (board.owner === uid) return 'owner';
  const member = (board.members || []).find((m) => (m.user?._id || m.user || '').toString() === uid);
  return member ? member.role : null;
}

function isStarredByUser(board, userId) {
  const user = findUserById(userId);
  if (!user) return false;
  return Array.isArray(user.starredBoards) && user.starredBoards.includes(board.id);
}

// Convert an internal memory board into the API shape the frontend expects.
export function serializeMemoryBoard(board, viewerId) {
  if (!board) return null;
  const ownerUser = findUserById(board.owner);
  const owner = ownerUser
    ? {
        id: ownerUser.id,
        _id: ownerUser.id,
        name: ownerUser.name,
        email: ownerUser.email,
        avatarColor: ownerUser.avatarColor,
        role: ownerUser.role,
      }
    : { id: board.owner, _id: board.owner, name: 'Owner', email: '', avatarColor: '#7F1D3F' };

  const members = (board.members || []).map((m) => {
    const u = findUserById(m.user);
    return {
      ...m,
      user: u
        ? { id: u.id, _id: u.id, name: u.name, email: u.email, avatarColor: u.avatarColor }
        : m.user,
    };
  });

  const collaborators = [
    {
      id: owner.id,
      name: owner.name,
      email: owner.email,
      avatarColor: owner.avatarColor,
      role: 'owner',
    },
    ...members.map((m) => ({
      id: m.user?.id || m.user,
      name: m.user?.name || 'Collaborator',
      email: m.user?.email || '',
      avatarColor: m.user?.avatarColor || '#A63D57',
      role: m.role,
      joinedAt: m.joinedAt,
    })),
  ];

  const elements = (board.elements || [])
    .filter((e) => !e.isDeleted)
    .slice()
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  return {
    _id: board.id,
    id: board.id,
    roomCode: board.roomCode,
    title: board.title,
    description: board.description,
    owner,
    createdBy: board.owner,
    members,
    collaborators,
    isPublic: board.isPublic,
    defaultRole: board.defaultRole,
    role: getMemoryUserRole(board, viewerId),
    backgroundColor: board.backgroundColor,
    backgroundType: board.backgroundType || 'solid',
    backgroundPattern: board.backgroundPattern || 'plain',
    background: {
      type: board.backgroundType || (board.backgroundPattern && board.backgroundPattern !== 'plain' ? 'pattern' : 'solid'),
      color: board.backgroundColor || '#ffffff',
      pattern: board.backgroundPattern || 'plain',
    },
    gridType: board.gridType,
    gridStyle: board.gridType,
    template: board.template,
    isStarred: isStarredByUser(board, viewerId),
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    elements,
  };
}

export function getMemoryOwnedAndJoinedBoards(userId) {
  const uid = userId?.toString();
  const owned = memoryStore.boards
    .filter((b) => b.owner === uid)
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .map((b) => serializeMemoryBoard(b, uid));
  const joined = memoryStore.boards
    .filter(
      (b) =>
        b.owner !== uid &&
        (b.members || []).some((m) => (m.user?._id || m.user || '').toString() === uid)
    )
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .map((b) => serializeMemoryBoard(b, uid));
  return { owned, joined };
}

export function getBoardsForUser(userId) {
  const { owned, joined } = getMemoryOwnedAndJoinedBoards(userId);
  return [...owned, ...joined];
}

export function getBoardById(boardId) {
  if (!boardId) return null;
  const id = boardId.toString();
  return memoryStore.boards.find((b) => b.id === id) || null;
}

export function getBoardByRoomCode(code) {
  const norm = (code || '').toUpperCase().replace(/[\s-]+/g, '');
  return (
    memoryStore.boards.find((b) => b.roomCode.replace(/[\s-]+/g, '') === norm) || null
  );
}

export function createBoard({
  title,
  description,
  isPublic = true,
  defaultRole = 'editor',
  backgroundColor = '#ffffff',
  backgroundType = 'solid',
  backgroundPattern = 'plain',
  gridType = 'dots',
  template = 'blank',
  user,
}) {
  const roomCode = generateRoomCode();
  const now = new Date().toISOString();
  const ownerId = (user._id || user.id).toString();

  const newBoard = {
    id: `b-${uuidv4().slice(0, 8)}`,
    roomCode,
    title: (title && title.trim()) || 'Untitled Whiteboard',
    description: (description && description.trim()) || '',
    owner: ownerId,
    isPublic: Boolean(isPublic),
    defaultRole: ['editor', 'viewer'].includes(defaultRole) ? defaultRole : 'editor',
    backgroundColor,
    backgroundType: backgroundType === 'pattern' ? 'pattern' : 'solid',
    backgroundPattern: ['plain', 'dots', 'grid', 'lines'].includes(backgroundPattern)
      ? backgroundPattern
      : 'plain',
    gridType: ['dots', 'lines', 'cross', 'none'].includes(gridType) ? gridType : 'dots',
    template: template || 'blank',
    createdAt: now,
    updatedAt: now,
    isStarred: false,
    members: [],
    elements: [],
  };

  memoryStore.boards.unshift(newBoard);
  return newBoard;
}

export function joinMemoryBoard(board, user) {
  const uid = (user._id || user.id).toString();
  if (board.owner === uid) return 'owner';

  const existing = (board.members || []).find(
    (m) => (m.user?._id || m.user || '').toString() === uid
  );
  if (existing) return existing.role;

  board.members.push({
    user: uid,
    role: board.defaultRole || 'editor',
    joinedAt: new Date().toISOString(),
  });
  return board.members[board.members.length - 1].role;
}

export function setMemoryBoardStar(board, userId, isStarred) {
  const user = findUserById(userId);
  if (!user) return false;
  if (!Array.isArray(user.starredBoards)) user.starredBoards = [];
  const idx = user.starredBoards.indexOf(board.id);
  if (isStarred && idx === -1) {
    user.starredBoards.push(board.id);
  } else if (!isStarred && idx !== -1) {
    user.starredBoards.splice(idx, 1);
  }
  return isStarred;
}

export function updateMemoryBoard(board, updates) {
  const {
    title,
    description,
    backgroundColor,
    backgroundType,
    backgroundPattern,
    gridType,
    isPublic,
    defaultRole,
  } = updates;
  if (title !== undefined && typeof title === 'string') {
    board.title = title.trim() || board.title;
  }
  if (description !== undefined && typeof description === 'string') {
    board.description = description.trim();
  }
  if (backgroundColor !== undefined && typeof backgroundColor === 'string') {
    board.backgroundColor = backgroundColor;
  }
  if (backgroundType && ['solid', 'pattern'].includes(backgroundType)) {
    board.backgroundType = backgroundType;
  }
  if (backgroundPattern && ['plain', 'dots', 'grid', 'lines'].includes(backgroundPattern)) {
    board.backgroundPattern = backgroundPattern;
  }
  if (gridType && ['dots', 'lines', 'cross', 'none'].includes(gridType)) {
    board.gridType = gridType;
  }
  if (isPublic !== undefined) {
    board.isPublic = Boolean(isPublic);
  }
  if (defaultRole && ['editor', 'viewer'].includes(defaultRole)) {
    board.defaultRole = defaultRole;
  }
  board.updatedAt = new Date().toISOString();
  return board;
}

export function addMemoryCollaborator(board, targetUser, role = 'editor') {
  const uid = (targetUser._id || targetUser.id).toString();
  const existing = (board.members || []).find(
    (m) => (m.user?._id || m.user || '').toString() === uid
  );
  if (existing) {
    existing.role = role;
  } else {
    board.members.push({
      user: uid,
      role,
      joinedAt: new Date().toISOString(),
    });
  }
  return board;
}

export function syncMemoryBoardElements(board, elements, userId) {
  if (!Array.isArray(board.elements)) board.elements = [];
  elements.forEach((elem, idx) => {
    const elementId = elem.id || elem.elementId || `el_${idx}`;
    const existing = board.elements.find((e) => e.elementId === elementId);
    const hasGeometry =
      elem.x !== undefined ||
      elem.y !== undefined ||
      elem.points ||
      elem.radius !== undefined ||
      elem.width !== undefined ||
      elem.height !== undefined ||
      elem.type === 'curve';
    const record = {
      id: elementId,
      elementId,
      type: elem.type || 'stroke',
      data: hasGeometry ? elem : elem.data || elem,
      zIndex: elem.zIndex !== undefined ? elem.zIndex : idx,
      lastModifiedBy: userId,
      isDeleted: Boolean(elem.isDeleted),
    };
    if (existing) {
      Object.assign(existing, record);
    } else {
      board.elements.push({ ...record, createdBy: userId });
    }
  });
  board.updatedAt = new Date().toISOString();
  return board.elements.filter((e) => !e.isDeleted).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
}

export function deleteMemoryBoard(boardId) {
  const id = boardId.toString();
  const idx = memoryStore.boards.findIndex((b) => b.id === id);
  if (idx !== -1) memoryStore.boards.splice(idx, 1);
  memoryStore.users.forEach((u) => {
    if (Array.isArray(u.starredBoards)) {
      u.starredBoards = u.starredBoards.filter((bId) => bId !== id);
    }
  });
  deleteMemoryInvitationsForBoard(id);
}

// ── Mail invitations (in-memory mode) ───────────────────────────────────────

export function findMemoryInvitationByTokenHash(tokenHash) {
  if (!tokenHash) return null;
  return memoryStore.invitations.find((item) => item.tokenHash === tokenHash) || null;
}

export function findMemoryPendingInvitation(boardId, email) {
  const normalizedEmail = (email || '').toLowerCase();
  return (
    memoryStore.invitations.find(
      (item) =>
        String(item.boardId) === String(boardId) &&
        item.email === normalizedEmail &&
        item.status === 'pending'
    ) || null
  );
}

export function createMemoryInvitation({
  boardId,
  email,
  role,
  tokenHash,
  invitedBy,
  expiresAt,
}) {
  const now = new Date().toISOString();
  const invitation = {
    id: `inv_${uuidv4().slice(0, 12)}`,
    boardId: boardId.toString(),
    email: email.toLowerCase(),
    role,
    tokenHash,
    invitedBy: invitedBy.toString(),
    status: 'pending',
    expiresAt: new Date(expiresAt).toISOString(),
    acceptedAt: null,
    acceptedBy: null,
    createdAt: now,
    updatedAt: now,
  };
  memoryStore.invitations.push(invitation);
  return invitation;
}

export function deleteMemoryInvitation(id) {
  const idx = memoryStore.invitations.findIndex((item) => item.id === id);
  if (idx !== -1) memoryStore.invitations.splice(idx, 1);
}

export function deleteMemoryInvitationsForBoard(boardId) {
  memoryStore.invitations = memoryStore.invitations.filter(
    (item) => String(item.boardId) !== String(boardId)
  );
}
