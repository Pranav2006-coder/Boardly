import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';
import { auth, googleProvider, firebaseConfigured } from '../services/firebase';
import { authApi } from '../services/api';

const AuthContext = createContext(null);

const FIREBASE_NOT_CONFIGURED =
  'Firebase is not configured. Add the VITE_FIREBASE_* variables to frontend/.env.local.';

function authErrorMessage(err) {
  const code = err?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Sign-in was cancelled.';
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'An account already exists with this email using a different sign-in method.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already exists with this email. Try signing in instead.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address.';
  }
  if (code === 'auth/missing-password') {
    return 'Enter your password.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters.';
  }
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') {
    return 'Incorrect email or password.';
  }
  if (code === 'auth/user-not-found') {
    return 'No account exists with this email.';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Wait a moment and try again.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'This domain is not authorized in Firebase Authentication settings.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'This sign-in method is not enabled in Firebase Console.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error. Check your connection and try again.';
  }
  if (code === 'auth/popup-blocked') {
    return 'The sign-in popup was blocked by the browser.';
  }
  return err?.message || 'Sign-in failed. Please try again.';
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('boardly_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [token, setToken] = useState(() => localStorage.getItem('boardly_token') || null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const syncInFlight = useRef(false);
  // One shared backend exchange per Firebase user, so the Firebase listener and
  // the email sign-in call never create the same user twice.
  const pendingSync = useRef({ uid: null, promise: null });

  const clearSession = useCallback(() => {
    setUser(null);
    setToken(null);
    localStorage.removeItem('boardly_token');
    localStorage.removeItem('boardly_user');
  }, []);

  const storeSession = useCallback((appToken, appUser) => {
    setToken(appToken);
    setUser(appUser);
    localStorage.setItem('boardly_token', appToken);
    localStorage.setItem('boardly_user', JSON.stringify(appUser));
  }, []);

  // Exchange a Firebase ID token for the app's backend JWT.
  const syncWithBackend = useCallback((firebaseUser) => {
    const uid = firebaseUser.uid;
    if (pendingSync.current.uid === uid && pendingSync.current.promise) {
      return pendingSync.current.promise;
    }
    const promise = (async () => {
      const idToken = await firebaseUser.getIdToken();
      const data = await authApi.firebaseLogin(idToken);
      storeSession(data.token, data.user);
      return data;
    })().finally(() => {
      if (pendingSync.current.promise === promise) {
        pendingSync.current = { uid: null, promise: null };
      }
    });
    pendingSync.current = { uid, promise };
    return promise;
  }, [storeSession]);

  // The API layer can refresh the backend JWT on its own. Keep React state in
  // sync, and clear the session when a refresh is not possible.
  useEffect(() => {
    const onSessionUpdated = (event) => {
      const data = event.detail || {};
      if (data.token) setToken(data.token);
      if (data.user) setUser(data.user);
    };
    const onSessionExpired = () => {
      clearSession();
      if (firebaseConfigured && auth) {
        signOut(auth).catch(() => {});
      }
    };
    window.addEventListener('boardly:session-updated', onSessionUpdated);
    window.addEventListener('boardly:session-expired', onSessionExpired);
    return () => {
      window.removeEventListener('boardly:session-updated', onSessionUpdated);
      window.removeEventListener('boardly:session-expired', onSessionExpired);
    };
  }, [clearSession]);

  // Subscribe to Firebase auth state. This restores the session on reload
  // and completes redirect-based sign-in.
  useEffect(() => {
    if (!firebaseConfigured) {
      setLoading(false);
      return undefined;
    }

    let active = true;

    (async () => {
      try {
        await setPersistence(auth, browserLocalPersistence);
        await getRedirectResult(auth);
      } catch (err) {
        if (active) setError(authErrorMessage(err));
      }
    })();

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!active) return;
      if (!firebaseUser) {
        syncInFlight.current = false;
        clearSession();
        setLoading(false);
        return;
      }

      syncInFlight.current = true;
      try {
        await syncWithBackend(firebaseUser);
        if (active) setError('');
      } catch (err) {
        if (active) {
          setError(err?.response?.data?.error || err?.message || 'Could not complete sign-in.');
        }
        clearSession();
        try {
          await signOut(auth);
        } catch {
          // Ignore sign-out failure
        }
      } finally {
        syncInFlight.current = false;
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [clearSession, syncWithBackend]);

  const signInWithGoogle = useCallback(async () => {
    setError('');
    if (!firebaseConfigured) {
      const message = FIREBASE_NOT_CONFIGURED;
      setError(message);
      return { success: false, error: message };
    }

    try {
      await setPersistence(auth, browserLocalPersistence);
      await signInWithPopup(auth, googleProvider);
      return { success: true };
    } catch (err) {
      const code = err?.code || '';
      // Popup blocked or unsupported browser: fall back to full-page redirect.
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/cancelled-popup-request'
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return { success: true };
        } catch (redirectErr) {
          const message = authErrorMessage(redirectErr);
          setError(message);
          return { success: false, error: message };
        }
      }
      const message = authErrorMessage(err);
      setError(message);
      return { success: false, error: message };
    }
  }, []);

  // Email/Password sign-in through Firebase.
  const signInWithEmail = useCallback(async (email, password, remember = true) => {
    setError('');
    if (!firebaseConfigured) {
      const message = FIREBASE_NOT_CONFIGURED;
      setError(message);
      return { success: false, error: message };
    }

    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
      const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
      await syncWithBackend(credential.user);
      return { success: true };
    } catch (err) {
      const message = err?.response?.data?.error || authErrorMessage(err);
      setError(message);
      return { success: false, error: message };
    }
  }, [syncWithBackend]);

  // Email/Password registration through Firebase.
  const signUpWithEmail = useCallback(async (name, email, password, remember = true) => {
    setError('');
    if (!firebaseConfigured) {
      const message = FIREBASE_NOT_CONFIGURED;
      setError(message);
      return { success: false, error: message };
    }

    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
      const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name && name.trim()) {
        await updateProfile(credential.user, { displayName: name.trim() });
      }
      await syncWithBackend(credential.user);
      return { success: true };
    } catch (err) {
      const message = err?.response?.data?.error || authErrorMessage(err);
      setError(message);
      return { success: false, error: message };
    }
  }, [syncWithBackend]);

  // Send a Firebase password reset email.
  const resetPassword = useCallback(async (email) => {
    setError('');
    if (!firebaseConfigured) {
      const message = FIREBASE_NOT_CONFIGURED;
      setError(message);
      return { success: false, error: message };
    }

    try {
      await sendPasswordResetEmail(auth, email.trim());
      return { success: true };
    } catch (err) {
      const message = authErrorMessage(err);
      setError(message);
      return { success: false, error: message };
    }
  }, []);

  const logout = useCallback(async () => {
    setError('');
    try {
      if (firebaseConfigured && auth) {
        await signOut(auth);
      }
    } catch {
      // Clear the local session even if Firebase sign-out fails
    }
    clearSession();
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        error,
        firebaseConfigured,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resetPassword,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);
