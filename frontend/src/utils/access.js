/**
 * Shared role helpers for board access.
 * The backend role is authoritative. These helpers keep the UI in sync.
 */

export const BOARD_ROLES = ['owner', 'editor', 'viewer'];

export function normalizeBoardRole(role) {
  if (typeof role !== 'string') return null;
  const value = role.trim().toLowerCase();
  return BOARD_ROLES.includes(value) ? value : null;
}

/**
 * Find the current user's role on a board object.
 * Checks the explicit API role first, then owner/member/collaborator data.
 */
export function deriveBoardRole(board, user) {
  if (!board) return null;

  const explicit = normalizeBoardRole(board.role || board.userRole);
  if (explicit) return explicit;

  const userId = user?.id || user?._id || user?.uid;
  if (!userId) return null;

  const ownerId = board.owner?._id || board.owner?.id || board.owner;
  if (ownerId && String(ownerId) === String(userId)) return 'owner';

  const members = Array.isArray(board.members) ? board.members : [];
  const member = members.find((m) => {
    const memberId = m.user?._id || m.user?.id || m.user;
    return memberId && String(memberId) === String(userId);
  });
  if (member) return normalizeBoardRole(member.role) || 'viewer';

  const collaborators = Array.isArray(board.collaborators) ? board.collaborators : [];
  const collaborator = collaborators.find(
    (c) => String(c.id || c._id) === String(userId)
  );
  if (collaborator) return normalizeBoardRole(collaborator.role);

  return null;
}

export function isViewerRole(role) {
  return normalizeBoardRole(role) === 'viewer';
}

export function canEditRole(role) {
  const normalized = normalizeBoardRole(role);
  return normalized === 'owner' || normalized === 'editor';
}

/**
 * View-only is forced for viewers. Editors and owners may still choose a
 * temporary view-only preview, but that choice must never unlock a viewer.
 */
export function resolveViewOnly({ boardRole, manualViewOnly = false }) {
  return isViewerRole(boardRole) || Boolean(manualViewOnly);
}

export function canToggleViewOnly(boardRole) {
  return !isViewerRole(boardRole);
}
