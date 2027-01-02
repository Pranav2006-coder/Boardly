import { useState, useEffect, useCallback, useRef } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import LandingPage from './components/Landing/LandingPage';
import AuthPage from './components/Auth/AuthPage';
import DashboardView from './components/Dashboard/DashboardView';
import WhiteboardWorkspace from './components/Workspace/WhiteboardWorkspace';
import NewBoardModal from './components/Modals/NewBoardModal';
import ShareModal from './components/Modals/ShareModal';
import TemplateGallery from './components/Templates/TemplateGallery';
import InviteAcceptPage from './components/Invite/InviteAcceptPage';
import { boardApi } from './services/api';
import {
  buildLoginRedirect,
  clearStoredRedirect,
  readRedirectTarget,
  readStoredRedirect,
  savePendingRedirect,
} from './utils/navigation';

/**
 * Read the current route from the browser URL.
 * Supported paths:
 *   /            -> landing (unauthenticated) or dashboard redirect (authenticated)
 *   /login       -> sign-in page
 *   /dashboard   -> dashboard (protected)
 *   /board/:id   -> whiteboard workspace (protected)
 *   /w/:id       -> share link alias for the workspace (protected)
 */
function readRoute() {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/login') return { name: 'login' };
  if (pathname === '/dashboard') return { name: 'dashboard' };
  if (pathname === '/templates') return { name: 'templates' };
  if (pathname === '/accept-invitation') {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    return { name: 'accept-invitation', token };
  }
  if (pathname.startsWith('/board/')) {
    return { name: 'board', boardId: decodeURIComponent(pathname.slice('/board/'.length)) };
  }
  if (pathname.startsWith('/w/')) {
    return { name: 'board', boardId: decodeURIComponent(pathname.slice('/w/'.length)) };
  }
  return { name: 'landing' };
}

function MainApp() {
  const { user, loading } = useAuth();
  const [route, setRoute] = useState(readRoute);
  const [boards, setBoards] = useState([]);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [shareModalBoard, setShareModalBoard] = useState(null);
  const [loadingBoards, setLoadingBoards] = useState(false);
  const processedCodeRef = useRef('');
  const joiningCodeRef = useRef(false);

  // History: ensure every entry has an index so Back can detect "no previous page".
  useEffect(() => {
    if (typeof window.history.state?.idx !== 'number') {
      window.history.replaceState({ ...(window.history.state || {}), idx: 0 }, '', window.location.href);
    }
    const onPopState = () => setRoute(readRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path, { replace = false } = {}) => {
    const currentIdx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
    const state = { idx: replace ? currentIdx : currentIdx + 1 };
    if (replace) {
      window.history.replaceState(state, '', path);
    } else {
      window.history.pushState(state, '', path);
    }
    setRoute(readRoute());
  }, []);

  // Internal Back buttons: go to the real previous page, or a safe default.
  const goBack = useCallback(
    (fallback = '/dashboard') => {
      const idx = typeof window.history.state?.idx === 'number' ? window.history.state.idx : 0;
      if (idx > 0) {
        window.history.back();
      } else {
        navigate(fallback, { replace: true });
      }
    },
    [navigate]
  );

  const loadBoards = useCallback(async () => {
    setLoadingBoards(true);
    try {
      const data = await boardApi.getBoards();
      setBoards(Array.isArray(data) ? data : []);
    } catch {
      // Never show boards the user does not own or that are not shared with them.
      setBoards([]);
    } finally {
      setLoadingBoards(false);
    }
  }, []);

  const handleJoinRoomCode = useCallback(async (code) => {
    const norm = code.replace(/[\s-]/g, '').toUpperCase();
    joiningCodeRef.current = true;
    try {
      // First attempt to join by code to gain membership (FR-02, AC-01)
      let joinRes = null;
      let joinError = null;
      try {
        joinRes = await boardApi.joinBoard(norm);
      } catch (err) {
        joinError = err;
      }

      let board = joinRes?.board || null;
      if (!board) {
        try {
          board = await boardApi.getBoardByRoomCode(norm);
        } catch (err) {
          joinError = err;
        }
      }

      if (board) {
        const boardId = board.id || board._id;
        const role = joinRes?.role || board.role || board.userRole;
        const boardWithRole = role ? { ...board, role } : board;
        setBoards((prev) => {
          if (!prev.find((b) => (b.id || b._id) === boardId)) {
            return [boardWithRole, ...prev];
          }
          return prev.map((b) =>
            (b.id || b._id) === boardId && role ? { ...b, role } : b
          );
        });
        navigate(`/board/${boardId}`);
        return;
      }

      // Already listed locally (for example a just-created board).
      const localMatch = boards.find(
        (b) => (b.roomCode || '').replace(/[\s-]/g, '').toUpperCase() === norm
      );
      if (localMatch) {
        navigate(`/board/${localMatch.id || localMatch._id}`);
        return;
      }

      const message =
        joinError?.response?.data?.error ||
        `Room "${code}" not found. Please verify the 6-digit room code.`;
      alert(message);
      const path = window.location.pathname;
      if (path.startsWith('/w/') || path.startsWith('/board/')) {
        navigate('/dashboard', { replace: true });
      }
    } finally {
      joiningCodeRef.current = false;
    }
  }, [boards, navigate]);

  // Initial boards fetch
  useEffect(() => {
    if (user) {
      let cancelled = false;
      Promise.resolve().then(() => {
        if (!cancelled) loadBoards();
      });
      return () => { cancelled = true; };
    }
  }, [user, loadBoards]);

  // Auth guards: protect app routes and bounce signed-in users away from landing/login.
  // Save the full destination (path, query and room code) before sign-in.
  const routeName = route.name;
  useEffect(() => {
    if (loading) return;
    const isProtected = routeName === 'dashboard' || routeName === 'board' || routeName === 'templates';
    if (!user && isProtected) {
      const target = window.location.pathname + window.location.search + window.location.hash;
      savePendingRedirect(target);
      navigate(buildLoginRedirect(target), { replace: true });
      return;
    }
    if (user && (routeName === 'login' || routeName === 'landing')) {
      const target = readRedirectTarget(window.location.search, readStoredRedirect());
      if (target) {
        clearStoredRedirect();
        navigate(target, { replace: true });
        return;
      }
      navigate('/dashboard', { replace: true });
    }
  }, [user, loading, routeName, navigate]);

  // Handle invite links on any page: ?code=XXXXXX (and /w/:id?code=...)
  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (!code) return;
    if (processedCodeRef.current === code) return;
    processedCodeRef.current = code;
    handleJoinRoomCode(code);
    params.delete('code');
    const qs = params.toString();
    const cleanPath = window.location.pathname + (qs ? `?${qs}` : '');
    window.history.replaceState(window.history.state, '', cleanPath);
  }, [user, routeName, handleJoinRoomCode]);

  // Unknown board id: send the user back to the dashboard instead of a blank screen.
  const activeBoard =
    route.name === 'board'
      ? boards.find((b) => (b.id || b._id) === route.boardId)
      : null;

  useEffect(() => {
    if (!user || loading) return;
    if (route.name !== 'board') return;
    if (activeBoard) return;
    if (loadingBoards) return;
    // A room code join may still be resolving for this board.
    if (joiningCodeRef.current) return;
    if (new URLSearchParams(window.location.search).get('code')) return;
    // Boards are loaded and this id does not exist
    navigate('/dashboard', { replace: true });
  }, [user, loading, route, activeBoard, loadingBoards, navigate]);

  const handleCreateBoard = async (boardData) => {
    try {
      const newBoard = await boardApi.createBoard(boardData);
      setBoards((prev) => [newBoard, ...prev]);
      navigate(`/board/${newBoard.id || newBoard._id}`);
    } catch (err) {
      alert(err?.response?.data?.error || 'Could not create the whiteboard. Please try again.');
    }
  };

  // Called after a board is created from a template. Add it to the list first,
  // otherwise the board route guard would send the user back to the dashboard.
  const handleBoardCreated = useCallback(
    (board) => {
      if (!board) return;
      const bId = board.id || board._id;
      setBoards((prev) => [board, ...prev.filter((b) => (b.id || b._id) !== bId)]);
      navigate(`/board/${bId}`);
    },
    [navigate]
  );

  const handleUpdateBoard = async (id, data) => {
    try {
      const updated = await boardApi.updateBoard(id, data);
      setBoards((prev) => prev.map((b) => (b.id || b._id) === id ? { ...b, ...updated } : b));
    } catch (err) {
      alert(err?.response?.data?.error || 'Could not update the whiteboard. Please try again.');
    }
  };

  const handleDeleteBoard = async (id) => {
    if (window.confirm('Are you sure you want to delete this board?')) {
      try {
        await boardApi.deleteBoard(id);
        setBoards((prev) => prev.filter((b) => (b.id || b._id) !== id));
        if (route.name === 'board' && route.boardId === id) goBack('/dashboard');
      } catch (err) {
        alert(err?.response?.data?.error || 'Could not delete the whiteboard. Please try again.');
      }
    }
  };

  const handleToggleStar = async (id) => {
    const target = boards.find((b) => (b.id || b._id) === id);
    if (!target) return;
    const next = !target.isStarred;
    try {
      const updated = await boardApi.starBoard(id, next);
      setBoards((prev) =>
        prev.map((b) =>
          (b.id || b._id) === id ? { ...b, isStarred: updated?.isStarred ?? next } : b
        )
      );
    } catch (err) {
      alert(err?.response?.data?.error || 'Could not update the star. Please try again.');
    }
  };

  const handleAddCollaborator = async (boardId, email, role) => {
    try {
      const result = await boardApi.inviteCollaborator(boardId, email, role);
      return {
        success: true,
        message: result?.message || 'Invitation email sent.',
      };
    } catch (err) {
      return {
        success: false,
        error: err?.response?.data?.error || 'Could not send the invitation. Please try again.',
      };
    }
  };

  const handleInvitationAccepted = useCallback((boardId, board) => {
    if (board && boardId) {
      const id = board.id || board._id || boardId;
      setBoards((prev) => [board, ...prev.filter((b) => (b.id || b._id) !== id)]);
      navigate(`/board/${id}`, { replace: true });
      return;
    }
    loadBoards().finally(() => navigate(`/board/${boardId}`, { replace: true }));
  }, [loadBoards, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center text-primary">
        <span className="material-symbols-outlined text-4xl animate-spin">progress_activity</span>
      </div>
    );
  }

  const spinner = (
    <div className="min-h-screen bg-background flex items-center justify-center text-primary">
      <span className="material-symbols-outlined text-4xl animate-spin">progress_activity</span>
    </div>
  );

  // Landing page — only for signed-out users
  if (route.name === 'landing') {
    if (user) return spinner;
    return (
      <LandingPage
        onGetStarted={() => navigate('/login')}
        onSignIn={() => navigate('/login')}
      />
    );
  }

  // Not signed in — protected routes redirect to /login via the guard above.
  if (!user) {
    if (route.name === 'accept-invitation') {
      const returnPath = `/accept-invitation?token=${encodeURIComponent(route.token || '')}`;
      return (
        <AuthPage
          onLoginSuccess={() => navigate(returnPath, { replace: true })}
          onBack={() => goBack('/')}
        />
      );
    }
    if (route.name === 'login' || route.name === 'dashboard' || route.name === 'board') {
      return (
        <AuthPage
          // The auth guard continues to the saved destination after sign-in.
          onLoginSuccess={() => {}}
          onBack={() => goBack('/')}
        />
      );
    }
    return spinner;
  }

  // Signed in on /login or wrong route: guard will replace to /dashboard.
  if (route.name === 'login') return spinner;

  // Invitation acceptance page. It accepts automatically when the email matches.
  if (route.name === 'accept-invitation') {
    return (
      <InviteAcceptPage
        token={route.token}
        onAccepted={handleInvitationAccepted}
        onBack={() => goBack('/dashboard')}
      />
    );
  }

  // Whiteboard workspace
  if (route.name === 'board') {
    if (!activeBoard) return spinner;
    return (
      <WhiteboardWorkspace
        board={activeBoard}
        onBackToDashboard={() => goBack('/dashboard')}
        onUpdateBoard={handleUpdateBoard}
        onAddCollaborator={handleAddCollaborator}
        onOpenTemplates={() => navigate(`/templates?board=${encodeURIComponent(activeBoard.id || activeBoard._id)}`)}
      />
    );
  }

  // Template gallery. The optional ?board=<id> tells the gallery it was opened
  // from inside an existing whiteboard editor, so a template replaces the
  // current canvas instead of creating a new board.
  if (route.name === 'templates') {
    const contextBoardId = new URLSearchParams(window.location.search).get('board');
    return (
      <TemplateGallery
        contextBoardId={contextBoardId}
        onBackToDashboard={() =>
          contextBoardId ? navigate(`/board/${contextBoardId}`, { replace: true }) : goBack('/dashboard')
        }
        onCanvasReplaced={(boardId) => navigate(`/board/${boardId}`, { replace: true })}
        onOpenBoard={(id) => navigate(`/board/${id}`)}
        onCreateBlankBoard={() => handleCreateBoard({ title: 'Untitled Whiteboard' })}
        onBoardCreated={handleBoardCreated}
      />
    );
  }

  // Otherwise, in Dashboard View
  return (
    <>
      <DashboardView
        boards={boards}
        loadingBoards={loadingBoards}
        onOpenBoard={(id) => navigate(`/board/${id}`)}
        onOpenNewModal={() => setNewModalOpen(true)}
        onJoinRoomCode={handleJoinRoomCode}
        onToggleStar={handleToggleStar}
        onDeleteBoard={handleDeleteBoard}
        onShareBoard={(b) => setShareModalBoard(b)}
        onOpenTemplates={() => navigate('/templates')}
      />

      {/* Modals */}
      <NewBoardModal
        isOpen={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        onCreateBoard={handleCreateBoard}
        onOpenTemplates={() => navigate('/templates')}
      />

      <ShareModal
        isOpen={!!shareModalBoard}
        onClose={() => setShareModalBoard(null)}
        board={shareModalBoard}
        onAddCollaborator={handleAddCollaborator}
      />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
