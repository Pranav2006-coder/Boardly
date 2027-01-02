import axios from 'axios';
import { auth as firebaseAuth } from './firebase';

// When running through Vite in development, requests to /api are proxied to http://localhost:5000/api
const API_BASE = import.meta.env.VITE_API_URL || '/api';
const TOKEN_KEY = 'boardly_token';
const USER_KEY = 'boardly_user';

const api = axios.create({
  baseURL: API_BASE,
  timeout: 10000,
});

const isAuthEndpoint = (url = '') => url.startsWith('/auth/');

// Always read the latest backend JWT from storage at request time.
// Auth endpoints must never receive a stale app JWT.
api.interceptors.request.use((config) => {
  if (!isAuthEndpoint(config.url || '')) {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

let refreshPromise = null;

/**
 * Re-exchange the current Firebase ID token for a fresh backend JWT.
 * One shared request is used when several API calls fail at the same time.
 */
async function refreshBackendSession() {
  if (!firebaseAuth || !firebaseAuth.currentUser) return null;
  const idToken = await firebaseAuth.currentUser.getIdToken(true);
  const res = await api.post('/auth/firebase', { idToken }, { skipAuthRecovery: true });
  const data = res.data;
  if (!data?.token) return null;
  localStorage.setItem(TOKEN_KEY, data.token);
  if (data.user) localStorage.setItem(USER_KEY, JSON.stringify(data.user));
  window.dispatchEvent(new CustomEvent('boardly:session-updated', { detail: data }));
  return data.token;
}

// On 401 (expired token, or backend restarted and lost the session user),
// get a new backend JWT and retry the request once. If that fails, clear the
// session so the app sends the user to sign in again.
api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const config = error?.config;
    const status = error?.response?.status;
    if (
      !config ||
      status !== 401 ||
      config._retried ||
      config.skipAuthRecovery ||
      isAuthEndpoint(config.url || '')
    ) {
      return Promise.reject(error);
    }

    config._retried = true;
    try {
      if (!refreshPromise) {
        refreshPromise = refreshBackendSession().finally(() => {
          refreshPromise = null;
        });
      }
      const newToken = await refreshPromise;
      if (!newToken) throw new Error('Session cannot be refreshed');
      config.headers = { ...(config.headers || {}), Authorization: `Bearer ${newToken}` };
      return api.request(config);
    } catch {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      window.dispatchEvent(new CustomEvent('boardly:session-expired'));
      return Promise.reject(error);
    }
  }
);

export const authApi = {
  // Exchange a Firebase ID token (Google or Email/Password sign-in) for the app's backend JWT
  firebaseLogin: async (idToken) => {
    const res = await api.post('/auth/firebase', { idToken });
    return res.data;
  },
  getMe: async () => {
    const res = await api.get('/auth/me');
    return res.data;
  },
};

export const boardApi = {
  getBoards: async () => {
    const res = await api.get('/boards');
    // Backend returns { success: true, owned: [...], joined: [...], boards: [...] }
    return res.data.boards || [...(res.data.owned || []), ...(res.data.joined || [])];
  },
  getBoard: async (id) => {
    const res = await api.get(`/boards/${id}`);
    const board = res.data.board;
    if (board) {
      if (res.data.elements) board.elements = res.data.elements;
      if (res.data.userRole) board.role = res.data.userRole;
    }
    return board;
  },
  getBoardByRoomCode: async (roomCode) => {
    const norm = (roomCode || '').replace(/[\s-]/g, '').toUpperCase();
    const res = await api.get(`/boards/code/${norm}`);
    const board = res.data.board;
    if (board) {
      if (res.data.elements) board.elements = res.data.elements;
      if (res.data.userRole) board.role = res.data.userRole;
    }
    return board;
  },
  joinBoard: async (code) => {
    const norm = (code || '').replace(/[\s-]/g, '').toUpperCase();
    const res = await api.post('/boards/join', { code: norm });
    return res.data;
  },
  createBoard: async (data) => {
    const res = await api.post('/boards', data);
    return res.data.board;
  },
  updateBoard: async (id, data) => {
    // Both PATCH and PUT supported on backend
    const res = await api.patch(`/boards/${id}`, data);
    return res.data.board;
  },
  starBoard: async (id, isStarred) => {
    const res = await api.patch(`/boards/${id}/star`, { isStarred });
    return res.data.board;
  },
  deleteBoard: async (id) => {
    const res = await api.delete(`/boards/${id}`);
    return res.data;
  },
  addCollaborator: async (id, email, role) => {
    const res = await api.post(`/boards/${id}/collaborators`, { email, role });
    return res.data.board;
  },
  inviteCollaborator: async (id, email, role) => {
    const res = await api.post(`/boards/${id}/invitations`, { email, role });
    return res.data;
  },
  revokeInvitation: async (id, invitationId) => {
    const res = await api.delete(`/boards/${id}/invitations/${invitationId}`);
    return res.data;
  },
  syncElements: async (id, elements) => {
    const res = await api.post(`/boards/${id}/elements`, { elements });
    return res.data.elements;
  },
  applyElementChanges: async (id, changes) => {
    const res = await api.post(`/boards/${id}/elements/apply`, changes);
    return res.data;
  },
  getBoardHistory: async (id) => {
    const res = await api.get(`/boards/${id}/history`);
    return res.data?.history || { undo: [], redo: [] };
  },
  saveBoardHistory: async (id, history) => {
    const res = await api.put(`/boards/${id}/history`, history);
    return res.data?.history || { undo: [], redo: [] };
  },
  updateBoardBackground: async (id, data) => {
    const res = await api.patch(`/boards/${id}/background`, data);
    return res.data?.background || null;
  },
};

export const invitationApi = {
  getInvitation: async (token) => {
    const res = await api.get(`/invitations/${encodeURIComponent(token)}`);
    return res.data;
  },
  acceptInvitation: async (token) => {
    const res = await api.post(`/invitations/${encodeURIComponent(token)}/accept`, {});
    return res.data;
  },
};

export const templateApi = {
  getTemplates: async (params) => {
    const res = await api.get('/templates', { params });
    return res.data;
  },
  getTemplate: async (id) => {
    const res = await api.get(`/templates/${id}`);
    return res.data.template;
  },
  createTemplate: async (data) => {
    const res = await api.post('/templates', data);
    return res.data.template;
  },
  updateTemplate: async (id, data) => {
    const res = await api.patch(`/templates/${id}`, data);
    return res.data.template;
  },
  deleteTemplate: async (id) => {
    const res = await api.delete(`/templates/${id}`);
    return res.data;
  },
  duplicateTemplate: async (id) => {
    const res = await api.post(`/templates/${id}/duplicate`, {});
    return res.data.template;
  },
  useTemplate: async (id, data = {}) => {
    const res = await api.post(`/templates/${id}/use`, data);
    return res.data;
  },
  applyTemplate: async (id, boardId) => {
    const res = await api.post(`/templates/${id}/apply`, { boardId });
    return res.data;
  },
  starTemplate: async (id, isStarred) => {
    const res = await api.patch(`/templates/${id}/star`, { isStarred });
    return res.data.template;
  },
  shareTemplate: async (id, email) => {
    const res = await api.post(`/templates/${id}/share`, { email });
    return res.data;
  },
  unshareTemplate: async (id, email) => {
    const res = await api.delete(`/templates/${id}/share`, { data: { email } });
    return res.data.template;
  },
};

export default api;
