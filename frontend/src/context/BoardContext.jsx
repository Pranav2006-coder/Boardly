/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useMemo, useCallback, useEffect } from 'react';
import { useAuth } from './AuthContext';
import {
  canToggleViewOnly,
  deriveBoardRole,
  resolveViewOnly,
} from '../utils/access';

const BoardContext = createContext(null);

export function BoardProvider({ board, children }) {
  const { user } = useAuth();
  const [elements, setElements] = useState(board?.elements || []);
  const [activeTool, setActiveTool] = useState('select');
  const [activeColor, setActiveColor] = useState('#111111');
  const [fillColor, setFillColor] = useState(null);
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [isDashed, setIsDashed] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [roleOverride, setRoleOverride] = useState(null);
  const [manualViewOnly, setManualViewOnly] = useState(false);

  const boardId = board?.id || board?._id || null;
  const derivedRole = useMemo(() => deriveBoardRole(board, user), [board, user]);
  const boardRole = roleOverride || derivedRole;
  const isViewer = boardRole === 'viewer';
  const isViewOnly = resolveViewOnly({ boardRole, manualViewOnly });

  // A new board starts with its own role, not a role from the old board.
  useEffect(() => {
    setRoleOverride(null);
    setManualViewOnly(false);
  }, [boardId]);

  // Server-verified roles always win. A viewer never gets an editor state.
  const applyBoardRole = useCallback((role) => {
    if (typeof role !== 'string' || !role.trim()) return;
    setRoleOverride(role.trim().toLowerCase());
    if (role.trim().toLowerCase() === 'viewer') {
      setManualViewOnly(false);
      setActiveTool('select');
      setSelectedId(null);
    }
  }, []);

  // Only owners and editors can choose a temporary view-only preview.
  // Viewers cannot switch themselves into editor mode.
  const setIsViewOnly = useCallback(
    (value) => {
      if (!canToggleViewOnly(boardRole)) return;
      setManualViewOnly(Boolean(value));
    },
    [boardRole]
  );

  // If the role becomes viewer, turn off any editing tool.
  useEffect(() => {
    if (!isViewer) return;
    setActiveTool('select');
    setSelectedId(null);
  }, [isViewer]);

  const upsertElement = useCallback((element) => {
    if (!element) return;
    setElements((prev) => {
      const index = prev.findIndex((el) => el.id === element.id);
      if (index >= 0) {
        const next = [...prev];
        next[index] = element;
        return next;
      }
      return [...prev, element];
    });
  }, []);

  const removeElement = useCallback((id) => {
    setElements((prev) => prev.filter((el) => el.id !== id));
  }, []);

  const clearElements = useCallback(() => {
    setElements([]);
  }, []);

  const value = useMemo(
    () => ({
      elements,
      setElements,
      activeTool,
      setActiveTool,
      activeColor,
      setActiveColor,
      fillColor,
      setFillColor,
      strokeWidth,
      setStrokeWidth,
      isDashed,
      setIsDashed,
      selectedId,
      setSelectedId,
      boardRole,
      isViewer,
      applyBoardRole,
      isViewOnly,
      setIsViewOnly,
      upsertElement,
      removeElement,
      clearElements,
    }),
    [
      elements,
      activeTool,
      activeColor,
      fillColor,
      strokeWidth,
      isDashed,
      selectedId,
      boardRole,
      isViewer,
      applyBoardRole,
      isViewOnly,
      setIsViewOnly,
      upsertElement,
      removeElement,
      clearElements,
    ]
  );

  return <BoardContext.Provider value={value}>{children}</BoardContext.Provider>;
}

export function useBoard() {
  const context = useContext(BoardContext);
  if (!context) {
    throw new Error('useBoard must be used within a BoardProvider');
  }
  return context;
}
