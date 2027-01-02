import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button, Input } from '../common';

/**
 * AuthPage Component for Boardly
 * Login / Sign Up tabs using Firebase Email/Password, plus Google sign-in.
 * Reuses shared Button, Input components and the existing visual design.
 */
export default function AuthPage({ onLoginSuccess, onBack }) {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    error,
    firebaseConfigured,
  } = useAuth();
  const [tab, setTab] = useState('login'); // 'login' | 'signup'
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [errorLocal, setErrorLocal] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(null); // 'form' | 'google' | 'reset' | null
  const [forgotMode, setForgotMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorLocal('');
    setInfo('');
    setLoading('form');

    let res;
    if (tab === 'login') {
      res = await signInWithEmail(email, password, rememberMe);
    } else {
      res = await signUpWithEmail(name, email, password, rememberMe);
    }

    setLoading(null);
    if (res.success) {
      if (onLoginSuccess) onLoginSuccess();
    } else {
      setErrorLocal(res.error || 'Authentication failed');
    }
  };

  const handleGoogle = async () => {
    setErrorLocal('');
    setInfo('');
    setLoading('google');
    const res = await signInWithGoogle();
    setLoading(null);
    if (res?.success) {
      if (onLoginSuccess) onLoginSuccess();
    } else {
      setErrorLocal(res?.error || 'Authentication failed');
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    setErrorLocal('');
    setInfo('');
    if (!resetEmail.trim()) {
      setErrorLocal('Enter your email address.');
      return;
    }
    setLoading('reset');
    const res = await resetPassword(resetEmail);
    setLoading(null);
    if (res.success) {
      setInfo('Password reset email sent. Check your inbox.');
      setForgotMode(false);
    } else {
      setErrorLocal(res.error || 'Could not send the reset email.');
    }
  };

  const shownError = errorLocal || error;

  return (
    <div className="min-h-screen relative overflow-x-hidden font-sans bg-[#FAF6F2] text-[#292323]">
      {/* Burgundy & Cream ambient background glows */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute -top-32 -left-32 w-[600px] h-[600px] rounded-full bg-[#FFF8F0] opacity-80 blur-3xl" />
        <div className="absolute -bottom-24 -right-24 w-[480px] h-[480px] rounded-full bg-[#E8DDD8]/50 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[500px] rounded-full bg-[#FAF6F2] blur-3xl" />
        {/* Subtle neutral dotted grid overlay */}
        <div
          className="absolute inset-0 opacity-40"
          style={{
            backgroundImage: 'radial-gradient(#D6CECA 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
      </div>

      {/* Top Header */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-white/90 backdrop-blur-xl border-b border-[#E8DDD8] shadow-xs">
        <div className="h-16 w-full max-w-[1440px] mx-auto px-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 group cursor-pointer">
              <div className="w-9 h-9 rounded-xl bg-[#7F1D3F] flex items-center justify-center shadow-burgundy-btn group-hover:bg-[#651630] transition-colors">
                <span className="material-symbols-outlined text-white text-[20px]">draw</span>
              </div>
              <span className="font-headline text-[22px] font-bold tracking-tight text-[#292323] group-hover:text-[#7F1D3F] transition-colors">
                Boardly
              </span>
            </div>
            <div className="h-4 w-px bg-[#E8DDD8] hidden sm:block" />
            <span className="hidden sm:inline-block text-xs text-[#786C6C] font-medium">
              Real-Time Visual Collaboration
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => (onBack ? onBack() : window.history.back())}
              icon={<span className="material-symbols-outlined text-[18px]">arrow_back</span>}
            >
              Back
            </Button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="relative z-10 w-full pt-20 pb-12 min-h-screen flex flex-col justify-center items-center px-4">
        {/* Floating canvas art elements (Burgundy & Cream) */}
        <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden select-none">
          {/* Floating Sticky (Top Left) */}
          <div className="absolute top-28 left-[6%] md:left-[10%] w-48 h-44 bg-[#FFF8F0] rounded-2xl shadow-lg rotate-[-5deg] p-4 opacity-90 hidden sm:flex flex-col justify-between transition-transform duration-700 hover:rotate-[-1deg] border border-[#E8DDD8]">
            <div className="flex items-center justify-between border-b border-[#E8DDD8] pb-1.5">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#7F1D3F]">Sprint 14</span>
              <span className="w-2 h-2 rounded-full bg-[#7F1D3F]" />
            </div>
            <div className="space-y-1.5 mt-2">
              <div className="h-2 w-4/5 bg-[#E8B7C2]/60 rounded" />
              <div className="h-2 w-3/5 bg-[#E8B7C2]/40 rounded" />
              <div className="h-2 w-2/3 bg-[#E8B7C2]/30 rounded" />
            </div>
            <div className="flex items-center gap-1.5 mt-2">
              <div className="w-5 h-5 rounded-full bg-[#7F1D3F] flex items-center justify-center text-[9px] font-bold text-white">AM</div>
              <span className="text-[10px] font-medium text-[#786C6C] font-mono">architecture.fig</span>
            </div>
          </div>

          {/* Floating Collaborator Cursor */}
          <div className="absolute top-[32%] left-[4%] md:left-[12%] flex flex-col items-start gap-1 opacity-90 hidden md:flex animate-pulse" style={{ animationDuration: '4s' }}>
            <svg className="w-5 h-5 -rotate-12 drop-shadow-md" fill="#7F1D3F" viewBox="0 0 24 24">
              <path d="M3.5 2.5l14 7-6 1.8-3.2 6.2z" />
            </svg>
            <div className="px-2.5 py-1 rounded-full bg-[#7F1D3F] text-white text-[11px] font-semibold tracking-wide shadow-md flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#E8B7C2]" />
              Sarah is drafting
            </div>
          </div>

          {/* Floating Selection Box (Bottom Right) */}
          <div className="absolute bottom-[16%] right-[6%] md:right-[12%] w-60 h-40 border-2 border-dashed border-[#A63D57]/60 rounded-2xl p-3 opacity-85 hidden lg:flex flex-col justify-between bg-white/80 backdrop-blur-xs border-[#E8DDD8]">
            <div className="flex justify-between items-center text-[11px] text-[#7F1D3F] font-mono font-bold">
              <span>Frame 02: Flowchart</span>
              <span className="material-symbols-outlined text-sm">aspect_ratio</span>
            </div>
            <div className="flex gap-2">
              <div className="w-9 h-9 rounded-xl bg-[#FFF8F0] border border-[#E8B7C2] flex items-center justify-center text-[#7F1D3F] text-xs font-bold">API</div>
              <div className="w-9 h-9 rounded-xl bg-[#FAF6F2] border border-[#E8DDD8] flex items-center justify-center text-[#292323] text-xs font-bold">AUTH</div>
              <div className="w-9 h-9 rounded-xl bg-white border border-[#E8DDD8] flex items-center justify-center text-[#A63D57] text-xs font-bold">SYNC</div>
            </div>
            <div className="text-[10px] text-[#786C6C] font-mono">1420 × 860px • 60 FPS</div>
          </div>
        </div>

        {/* Auth Card */}
        <div className="relative z-10 w-full max-w-[460px] mx-auto">
          <div className="absolute -inset-2 bg-gradient-to-br from-[#E8B7C2]/30 via-[#FFF8F0]/40 to-transparent rounded-3xl blur-xl opacity-70 -z-10" />

          <div className="bg-white rounded-3xl shadow-[0_20px_60px_-15px_rgba(41,35,35,0.12)] p-7 sm:p-9 border border-[#E8DDD8] relative animate-fade-in-up">
            {/* Logo & Headline */}
            <div className="flex flex-col items-center mb-6">
              <div className="w-12 h-12 rounded-2xl bg-[#7F1D3F] flex items-center justify-center shadow-burgundy-btn mb-3 hover:scale-105 transition-transform duration-200">
                <span className="material-symbols-outlined text-white text-[26px]">draw</span>
              </div>
              <h1 className="font-headline text-2xl font-bold tracking-tight text-[#292323] text-center">Boardly</h1>
              <p className="text-xs text-[#786C6C] text-center mt-0.5">Create. Collaborate. Imagine.</p>
            </div>

            {!firebaseConfigured && (
              <div className="mb-4 p-3 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs flex items-start gap-2">
                <span className="material-symbols-outlined text-base">warning</span>
                <span>
                  Firebase is not configured yet. Add the VITE_FIREBASE_* variables to frontend/.env.local, then restart the dev server.
                </span>
              </div>
            )}

            {forgotMode ? (
              <div>
                <h2 className="font-headline text-lg font-bold text-[#292323] text-center mb-1">Reset your password</h2>
                <p className="text-xs text-[#786C6C] text-center mb-5">
                  Enter your email and we will send you a reset link.
                </p>

                {shownError && (
                  <div className="mb-4 p-3 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs flex items-center gap-2">
                    <span className="material-symbols-outlined text-base">error</span>
                    <span>{shownError}</span>
                  </div>
                )}

                <form onSubmit={handleReset} className="space-y-4">
                  <Input
                    label="WORK EMAIL"
                    type="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="name@company.com"
                    icon={<span className="material-symbols-outlined text-[19px]">mail</span>}
                  />

                  <Button
                    type="submit"
                    variant="primary"
                    fullWidth
                    loading={loading === 'reset'}
                    icon={<span className="material-symbols-outlined text-base">send</span>}
                    iconPosition="right"
                    className="h-11 mt-2"
                  >
                    Send Reset Email
                  </Button>

                  <button
                    type="button"
                    onClick={() => { setForgotMode(false); setErrorLocal(''); }}
                    className="w-full text-center text-xs text-[#7F1D3F] hover:text-[#651630] hover:underline font-medium"
                  >
                    Back to login
                  </button>
                </form>
              </div>
            ) : (
              <>
                {/* Tab Switcher */}
                <div className="bg-[#FFF8F0] p-1 rounded-2xl flex items-center mb-6 border border-[#E8DDD8]">
                  <button
                    type="button"
                    onClick={() => { setTab('login'); setErrorLocal(''); setInfo(''); }}
                    className={`flex-1 py-2 text-center text-sm font-semibold rounded-xl transition-all duration-200 flex items-center justify-center gap-1.5 ${
                      tab === 'login'
                        ? 'bg-[#7F1D3F] text-white shadow-sm'
                        : 'text-[#786C6C] hover:text-[#292323]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[17px]">lock</span>
                    Login
                  </button>
                  <button
                    type="button"
                    onClick={() => { setTab('signup'); setErrorLocal(''); setInfo(''); }}
                    className={`flex-1 py-2 text-center text-sm font-semibold rounded-xl transition-all duration-200 flex items-center justify-center gap-1.5 ${
                      tab === 'signup'
                        ? 'bg-[#7F1D3F] text-white shadow-sm'
                        : 'text-[#786C6C] hover:text-[#292323]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[17px]">person_add</span>
                    Sign Up
                  </button>
                </div>

                {/* Error / Info Messages */}
                {shownError && (
                  <div className="mb-4 p-3 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs flex items-center gap-2">
                    <span className="material-symbols-outlined text-base">error</span>
                    <span>{shownError}</span>
                  </div>
                )}
                {info && (
                  <div className="mb-4 p-3 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs flex items-center gap-2">
                    <span className="material-symbols-outlined text-base">check_circle</span>
                    <span>{info}</span>
                  </div>
                )}

                {/* Form */}
                <form onSubmit={handleSubmit} className="space-y-4">
                  {tab === 'signup' && (
                    <Input
                      label="FULL NAME"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Alex Morgan"
                      icon={<span className="material-symbols-outlined text-[19px]">badge</span>}
                    />
                  )}

                  <Input
                    label="WORK EMAIL"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    icon={<span className="material-symbols-outlined text-[19px]">mail</span>}
                  />

                  <div>
                    <Input
                      label="PASSWORD"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      icon={<span className="material-symbols-outlined text-[19px]">lock</span>}
                      rightIcon={
                        <span className="material-symbols-outlined text-[19px]">
                          {showPassword ? 'visibility_off' : 'visibility'}
                        </span>
                      }
                      onRightIconClick={() => setShowPassword(!showPassword)}
                    />
                  </div>

                  {tab === 'login' && (
                    <div className="flex items-center justify-between pt-0.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id="remember"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 rounded accent-[#7F1D3F] border-[#E8DDD8]"
                        />
                        <label htmlFor="remember" className="text-xs text-[#786C6C] select-none cursor-pointer">
                          Remember me
                        </label>
                      </div>

                      <button
                        type="button"
                        onClick={() => { setResetEmail(email); setForgotMode(true); setErrorLocal(''); setInfo(''); }}
                        className="text-xs text-[#7F1D3F] hover:text-[#651630] hover:underline font-medium"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}

                  <Button
                    type="submit"
                    variant="primary"
                    fullWidth
                    loading={loading === 'form'}
                    disabled={loading !== null}
                    icon={<span className="material-symbols-outlined text-base">arrow_forward</span>}
                    iconPosition="right"
                    className="h-11 mt-2"
                  >
                    {tab === 'login' ? 'Continue to Workspace' : 'Create Free Account'}
                  </Button>
                </form>

                {/* Divider */}
                <div className="flex items-center my-5">
                  <div className="h-px bg-[#E8DDD8] flex-1" />
                  <span className="px-3 text-[11px] uppercase tracking-wider text-[#786C6C] font-medium">or continue with</span>
                  <div className="h-px bg-[#E8DDD8] flex-1" />
                </div>

                {/* Google Sign-In */}
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  loading={loading === 'google'}
                  disabled={loading !== null}
                  onClick={handleGoogle}
                  className="h-11 justify-center"
                  icon={
                    <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.75h3.56c2.08-1.92 3.28-4.74 3.28-8.08z" />
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.75c-.98.66-2.24 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
                      <path fill="#FBBC05" d="M5.84 14.12a6.6 6.6 0 0 1 0-4.24V7.04H2.18a11 11 0 0 0 0 9.92l3.66-2.84z" />
                      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.04l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
                    </svg>
                  }
                >
                  Continue with Google
                </Button>

                <p className="text-[11px] text-center text-[#786C6C] mt-5">
                  Your session stays signed in on this device until you sign out.
                </p>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
