import { useEffect, useRef, useState } from 'react';
import { invitationApi } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../common';

/**
 * Invitation acceptance page.
 * The invitation is accepted automatically after the user is authenticated
 * with the invited email address.
 */
export default function InviteAcceptPage({ token, onAccepted, onBack }) {
  const { user, logout } = useAuth();
  const [invitation, setInvitation] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [acceptError, setAcceptError] = useState('');
  const startedRef = useRef(false);

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      setError('This invitation link is invalid.');
      return undefined;
    }
    (async () => {
      try {
        const data = await invitationApi.getInvitation(token);
        if (active) setInvitation(data.invitation || null);
      } catch (err) {
        if (active) {
          setError(err?.response?.data?.error || 'This invitation is invalid or no longer available.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (loading || error || !invitation || !user || startedRef.current) return;
    startedRef.current = true;
    (async () => {
      setAccepting(true);
      setAcceptError('');
      try {
        const data = await invitationApi.acceptInvitation(token);
        if (onAccepted) onAccepted(data.boardId, data.board);
      } catch (err) {
        setAcceptError(
          err?.response?.data?.error || 'Could not accept the invitation. Please try again.'
        );
        setAccepting(false);
      }
    })();
  }, [loading, error, invitation, user, token, onAccepted]);

  const roleText = invitation?.role === 'viewer' ? 'View only' : 'Can edit';
  const expiresText = invitation?.expiresAt
    ? new Date(invitation.expiresAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : '';

  return (
    <div className="min-h-screen relative overflow-hidden bg-[#FAF6F2] text-[#292323] flex items-center justify-center px-4 py-12">
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute -top-32 -left-32 w-[600px] h-[600px] rounded-full bg-[#FFF8F0] opacity-80 blur-3xl" />
        <div className="absolute -bottom-24 -right-24 w-[480px] h-[480px] rounded-full bg-[#E8DDD8]/50 blur-3xl" />
      </div>

      <div className="relative z-10 w-full max-w-[480px]">
        <div className="bg-white rounded-3xl shadow-[0_20px_60px_-15px_rgba(41,35,35,0.12)] p-7 sm:p-9 border border-[#E8DDD8]">
          <div className="flex flex-col items-center mb-6">
            <div className="w-12 h-12 rounded-2xl bg-[#7F1D3F] flex items-center justify-center shadow-burgundy-btn mb-3">
              <span className="material-symbols-outlined text-white text-[26px]">mail</span>
            </div>
            <h1 className="font-headline text-2xl font-bold tracking-tight text-[#292323] text-center">
              Board invitation
            </h1>
            <p className="text-xs text-[#786C6C] text-center mt-1">
              Create. Collaborate. Imagine.
            </p>
          </div>

          {loading && (
            <div className="py-10 flex flex-col items-center gap-3 text-sm text-[#786C6C]">
              <span className="material-symbols-outlined text-3xl animate-spin text-[#7F1D3F]">
                progress_activity
              </span>
              Loading invitation...
            </div>
          )}

          {!loading && error && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-red-50 text-red-700 border border-red-200 text-sm flex items-start gap-2">
                <span className="material-symbols-outlined text-base mt-0.5">error</span>
                <span>{error}</span>
              </div>
              <Button variant="primary" fullWidth onClick={onBack} className="h-11">
                Back to Boardly
              </Button>
            </div>
          )}

          {!loading && !error && invitation && (
            <div className="space-y-5">
              <div className="rounded-2xl bg-[#FAF6F2] border border-[#E8DDD8] p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C]">
                    Board
                  </span>
                  <span className="text-sm font-bold text-[#292323] text-right">
                    {invitation.boardName}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C]">
                    Invited by
                  </span>
                  <span className="text-sm font-semibold text-[#292323] text-right">
                    {invitation.inviterName}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C]">
                    Permission
                  </span>
                  <span className="text-sm font-semibold text-[#292323] text-right">
                    {roleText}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C]">
                    Invited email
                  </span>
                  <span className="text-sm font-semibold text-[#292323] text-right">
                    {invitation.email}
                  </span>
                </div>
                {expiresText && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#786C6C]">
                      Expires
                    </span>
                    <span className="text-sm font-semibold text-[#292323] text-right">
                      {expiresText}
                    </span>
                  </div>
                )}
              </div>

              {user && (
                <p className="text-xs text-center text-[#786C6C]">
                  Signed in as <span className="font-semibold text-[#292323]">{user.email}</span>
                </p>
              )}

              {accepting && !acceptError && (
                <div className="p-3 rounded-xl bg-[#FFF8F0] text-[#7F1D3F] border border-[#E8B7C2]/60 text-sm flex items-center justify-center gap-2">
                  <span className="material-symbols-outlined text-base animate-spin">
                    progress_activity
                  </span>
                  Accepting invitation...
                </div>
              )}

              {acceptError && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs flex items-start gap-2">
                    <span className="material-symbols-outlined text-base mt-0.5">error</span>
                    <span>{acceptError}</span>
                  </div>
                  <Button
                    variant="outline"
                    fullWidth
                    onClick={() => logout()}
                    className="h-10"
                    icon={<span className="material-symbols-outlined text-[18px]">logout</span>}
                  >
                    Sign out and use another account
                  </Button>
                  <Button variant="ghost" fullWidth onClick={onBack} className="h-9">
                    Back to Boardly
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
