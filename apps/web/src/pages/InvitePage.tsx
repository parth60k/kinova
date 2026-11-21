import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import type { InvitationDetailsResponse, InvitableRole, CircleRole } from '@kinova/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { getRoleBadge } from '../components/CircleSwitcher';
import { formatCircleDate } from '../components/CircleOverview';
import DeclineInvitationModal from '../components/DeclineInvitationModal';

const TOKEN_HEX_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Validates whether a given token is a valid 64-character hexadecimal string.
 */
export function validateInvitationToken(token: string | null | undefined): boolean {
  if (!token) return false;
  return TOKEN_HEX_REGEX.test(token.trim());
}

/**
 * Formats expiration timestamp and calculates whether an invitation is expired.
 */
export function formatInvitationExpiry(expiresAt: string): {
  formatted: string;
  isExpired: boolean;
  daysRemaining: number;
} {
  const expiryDate = new Date(expiresAt);
  const now = Date.now();
  const isExpired = expiryDate.getTime() <= now;
  const diffMs = expiryDate.getTime() - now;
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

  return {
    formatted: formatCircleDate(expiresAt),
    isExpired,
    daysRemaining,
  };
}

/**
 * Maps API errors or codes to human-readable error titles and descriptions.
 */
export function mapInvitationError(err: unknown): {
  title: string;
  description: string;
  code?: string;
} {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'INVALID_TOKEN':
        return {
          title: 'Invalid Invitation Link',
          description: 'This invitation link is not formatted correctly. Please verify the URL.',
          code: err.code,
        };
      case 'INVITATION_NOT_FOUND':
        return {
          title: 'Invitation Not Found',
          description: 'This invitation link does not exist or has been removed.',
          code: err.code,
        };
      case 'INVITATION_EXPIRED':
        return {
          title: 'Invitation Expired',
          description: 'This invitation has expired. Please ask the circle owner to send a new invitation.',
          code: err.code,
        };
      case 'INVITATION_NOT_PENDING':
      case 'INVITATION_ALREADY_USED':
        return {
          title: 'Invitation Unavailable',
          description: 'This invitation has already been accepted or is no longer pending.',
          code: err.code,
        };
      case 'CIRCLE_CLOSED':
        return {
          title: 'Care Circle Closed',
          description: 'The care circle associated with this invitation has been closed.',
          code: err.code,
        };
      case 'EMAIL_MISMATCH':
        return {
          title: 'Email Address Mismatch',
          description: 'This invitation was sent to a different email address than your current logged-in account.',
          code: err.code,
        };
      case 'EMAIL_NOT_VERIFIED':
        return {
          title: 'Email Verification Required',
          description: 'Your account email address must be verified before you can accept this invitation.',
          code: err.code,
        };
      case 'ALREADY_A_MEMBER':
        return {
          title: 'Already a Member',
          description: 'You are already an active member of this care circle.',
          code: err.code,
        };
      default:
        return {
          title: 'Unable to Load Invitation',
          description: err.message || 'An error occurred while loading this invitation.',
          code: err.code,
        };
    }
  }

  const message = (err as any)?.message || 'An unexpected error occurred.';
  return {
    title: 'Invitation Error',
    description: message,
  };
}

/**
 * Provides helpful descriptive text for invitable circle roles.
 */
export function getInvitedRoleDescription(role: InvitableRole): string {
  switch (role) {
    case 'FAMILY_MEMBER':
      return 'Coordinate care, view team members, and participate in care decisions.';
    case 'HELPER':
      return 'Assist with scheduled care tasks, updates, and daily support.';
    case 'RECIPIENT':
      return 'View care schedule, updates, and communicate with your care circle.';
    default:
      return 'Join this circle to coordinate care.';
  }
}

export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: authLoading, signOut } = useAuth();
  const { refreshCircles, selectCircle } = useCircle();

  const [preview, setPreview] = useState<InvitationDetailsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewError, setPreviewError] = useState<{
    title: string;
    description: string;
    code?: string;
  } | null>(null);

  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<{
    title: string;
    description: string;
    code?: string;
  } | null>(null);

  const [accepted, setAccepted] = useState(false);
  const [acceptedCircleId, setAcceptedCircleId] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);
  const [isDeclineModalOpen, setIsDeclineModalOpen] = useState(false);

  // Load preview data
  const loadPreview = useCallback(async (tokenStr: string) => {
    if (!validateInvitationToken(tokenStr)) {
      setPreviewError({
        title: 'Invalid Invitation Link',
        description: 'The invitation link appears to be malformed or invalid.',
        code: 'INVALID_TOKEN',
      });
      setLoading(false);
      return;
    }

    setLoading(true);
    setPreviewError(null);

    try {
      const res = await api.invitations.preview(tokenStr.trim());
      setPreview(res.data);
    } catch (err: unknown) {
      setPreviewError(mapInvitationError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      loadPreview(token);
    } else {
      setPreviewError({
        title: 'Missing Invitation Token',
        description: 'No invitation token was provided in the URL.',
      });
      setLoading(false);
    }
  }, [token, loadPreview]);

  // Clean the URL to remove the single-use token after acceptance or rejection
  const scrubTokenFromUrl = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && window.history) {
        window.history.replaceState(null, '', '/');
      }
    } catch {
      // Ignore history API restriction
    }
  }, []);

  // Handle invitation acceptance
  async function handleAccept() {
    if (!token || !validateInvitationToken(token)) return;

    setActionLoading(true);
    setActionError(null);

    try {
      const res = await api.invitations.accept({ token: token.trim() });
      setAccepted(true);
      setAcceptedCircleId(res.data.circleId);

      // Scrub token from URL to preserve bearer secret cleanliness
      scrubTokenFromUrl();

      // Refresh user circles and select the newly joined circle
      await refreshCircles();
      await selectCircle(res.data.circleId);
    } catch (err: unknown) {
      const mapped = mapInvitationError(err);
      setActionError(mapped);
    } finally {
      setActionLoading(false);
    }
  }

  // Handle invitation decline / rejection
  async function handleConfirmDecline() {
    if (!token || !validateInvitationToken(token)) return;

    try {
      await api.invitations.reject(token.trim());
      setIsDeclineModalOpen(false);
      setDeclined(true);
      scrubTokenFromUrl();
    } catch (err: unknown) {
      throw err; // Let DeclineInvitationModal display the error
    }
  }

  // Handle account switch
  async function handleSwitchAccount() {
    await signOut();
    navigate('/auth', {
      state: { returnTo: location.pathname },
    });
  }

  // Navigate unauthenticated user to auth page with returnTo in memory state
  function handleGoToAuth() {
    navigate('/auth', {
      state: { returnTo: location.pathname },
    });
  }

  // ---------------------------------------------------------------------------
  // RENDER STATES
  // ---------------------------------------------------------------------------

  // 1. Loading State
  if (loading || authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 antialiased">
        <div className="bg-white rounded-3xl shadow-sm border border-[#DDE5D1] p-8 max-w-md w-full text-center">
          <div className="flex flex-col items-center justify-center gap-3 text-[#57635A]">
            <svg className="animate-spin h-7 w-7 text-[#073B2C]" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <p className="text-xs font-medium">Verifying invitation details...</p>
          </div>
        </div>
      </div>
    );
  }

  // 2. Preview Error State (Invalid token, 404, Expired, Revoked, Circle Closed)
  if (previewError || !preview) {
    const errorInfo = previewError || {
      title: 'Invitation Unavailable',
      description: 'This invitation could not be loaded.',
    };

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 py-12 antialiased">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-sm p-8 text-center border border-[#DDE5D1]">
          <div className="w-16 h-16 bg-[#FAF8F3] text-amber-600 rounded-2xl flex items-center justify-center text-2xl mx-auto mb-4 border border-[#DDE5D1]">
            ✉️
          </div>
          <h2 className="font-serif text-2xl font-normal text-[#073B2C] mb-2">
            {errorInfo.title}
          </h2>
          <p className="text-xs text-[#57635A] leading-relaxed mb-6">
            {errorInfo.description}
          </p>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => navigate('/')}
              className="w-full py-2.5 px-4 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-bold rounded-xl transition text-xs shadow-xs cursor-pointer"
            >
              Go to Kinova Home
            </button>
            {!user && (
              <button
                type="button"
                onClick={() => navigate('/auth')}
                className="w-full py-2.5 px-4 bg-white border border-[#DDE5D1] hover:bg-[#FAF8F3] text-[#073B2C] font-semibold rounded-xl transition text-xs cursor-pointer"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 3. Accepted State
  if (accepted) {
    const roleBadge = getRoleBadge(preview.role as CircleRole);

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 py-12 antialiased">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-sm p-8 text-center border border-[#DDE5D1]">
          <div className="w-16 h-16 bg-[#EEF3E7] text-emerald-700 rounded-2xl flex items-center justify-center text-3xl mx-auto mb-4 border border-[#DDE5D1]">
            🎉
          </div>
          <h2 className="font-serif text-2xl font-normal text-[#073B2C] mb-1">
            Welcome to the Circle!
          </h2>
          <p className="text-xs text-[#57635A] mb-4">
            You are now a member of <span className="font-semibold text-[#202521]">{preview.circleName}</span>.
          </p>

          <div className="p-4 bg-[#FAF8F3] border border-[#DDE5D1] rounded-2xl mb-6 text-left">
            <div className="flex items-center justify-between gap-3 mb-2">
              <span className="text-xs text-[#57635A] font-medium">Assigned Role:</span>
              <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${roleBadge.className}`}>
                {roleBadge.label}
              </span>
            </div>
            <p className="text-xs text-[#57635A]">
              {getInvitedRoleDescription(preview.role)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full py-2.5 px-4 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-bold rounded-xl transition text-xs shadow-xs cursor-pointer"
          >
            Go to Circle Dashboard
          </button>
        </div>
      </div>
    );
  }

  // 4. Declined State
  if (declined) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 py-12 antialiased">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-sm p-8 text-center border border-[#DDE5D1]">
          <div className="w-16 h-16 bg-[#FAF8F3] text-[#57635A] rounded-2xl flex items-center justify-center text-2xl mx-auto mb-4 border border-[#DDE5D1]">
            ✋
          </div>
          <h2 className="font-serif text-2xl font-normal text-[#073B2C] mb-2">
            Invitation Declined
          </h2>
          <p className="text-xs text-[#57635A] leading-relaxed mb-6">
            You have declined the invitation to join <span className="font-semibold text-[#202521]">{preview.circleName}</span>. This invitation is now closed.
          </p>

          <button
            type="button"
            onClick={() => navigate('/')}
            className="w-full py-2.5 px-4 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-bold rounded-xl transition text-xs shadow-xs cursor-pointer"
          >
            Go to Kinova Home
          </button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Active Preview Landing Page (Authenticated or Unauthenticated)
  // ---------------------------------------------------------------------------
  const roleBadge = getRoleBadge(preview.role as CircleRole);
  const expiryInfo = formatInvitationExpiry(preview.expiresAt);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] px-4 py-12 antialiased">
      <div className="w-full max-w-lg">
        {/* Brand header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#DDF45B] text-[#073B2C] text-xl font-bold mb-3 shadow-xs">
            K
          </div>
          <h1 className="font-serif text-3xl font-normal text-[#073B2C]">Kinova</h1>
          <p className="text-xs text-[#57635A] mt-0.5">Family care coordination</p>
        </div>

        {/* Invitation card */}
        <div className="bg-white rounded-3xl shadow-sm border border-[#DDE5D1] overflow-hidden">
          {/* Card header banner */}
          <div className="p-6 bg-[#FAF8F3] border-b border-[#DDE5D1]">
            <span className="text-[10px] font-bold text-[#073B2C] uppercase tracking-wider block mb-1">
              Care Circle Invitation
            </span>
            <h2 className="font-serif text-2xl font-normal text-[#073B2C]">
              {preview.circleName}
            </h2>
            <p className="text-xs text-[#57635A] mt-1">
              You have been invited to join this care team.
            </p>
          </div>

          <div className="p-6 space-y-5">
            {/* Role & expiration details */}
            <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-xl space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-600">Invited Role</span>
                <span className={`text-xs font-semibold px-2.5 py-0.5 rounded border ${roleBadge.className}`}>
                  {roleBadge.label}
                </span>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                {getInvitedRoleDescription(preview.role)}
              </p>

              <div className="pt-2 border-t border-slate-200/60 flex items-center justify-between text-xs text-slate-500">
                <span>Expires:</span>
                <span className={expiryInfo.isExpired ? 'text-red-600 font-semibold' : 'text-slate-700'}>
                  {expiryInfo.isExpired ? 'Expired' : expiryInfo.formatted}
                </span>
              </div>
            </div>

            {/* Action error display (Email Mismatch, Verification, etc.) */}
            {actionError && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 space-y-2">
                <div className="flex items-center gap-2 font-bold text-red-900">
                  <span>⚠️</span>
                  <span>{actionError.title}</span>
                </div>
                <p className="leading-relaxed">{actionError.description}</p>

                {actionError.code === 'EMAIL_MISMATCH' && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={handleSwitchAccount}
                      className="px-3 py-1.5 bg-red-100 hover:bg-red-200 text-red-800 font-semibold rounded-lg transition text-xs flex items-center gap-1.5"
                    >
                      Sign In with Invited Email
                    </button>
                  </div>
                )}

                {actionError.code === 'ALREADY_A_MEMBER' && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => navigate('/')}
                      className="px-3 py-1.5 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-semibold rounded-lg transition text-xs shadow-xs cursor-pointer"
                    >
                      Go to Circle Dashboard
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Expired state notice */}
            {expiryInfo.isExpired ? (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-center">
                <p className="text-xs font-semibold text-amber-800">
                  This invitation link has expired.
                </p>
                <p className="text-xs text-amber-700 mt-1">
                  Please ask the circle owner to send an updated invitation.
                </p>
              </div>
            ) : user ? (
              /* Authenticated User Actions */
              <div className="space-y-4">
                <div className="p-3 bg-[#FAF8F3] border border-[#DDE5D1] rounded-xl text-xs text-[#202521]">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[#57635A] block text-[11px]">Accepting as:</span>
                      <span className="font-semibold text-[#202521]">{user.email}</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleSwitchAccount}
                      className="text-[#073B2C] hover:underline font-bold text-[11px] cursor-pointer"
                    >
                      Switch Account
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={handleAccept}
                    disabled={actionLoading}
                    className="w-full py-2.5 px-4 bg-[#073B2C] hover:bg-[#0B4E3B] disabled:opacity-50 text-[#FAF8F3] font-bold rounded-xl transition text-xs flex items-center justify-center gap-2 shadow-xs cursor-pointer"
                  >
                    {actionLoading ? (
                      <>
                        <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                        </svg>
                        <span>Joining Circle...</span>
                      </>
                    ) : (
                      <span>Accept Invitation</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsDeclineModalOpen(true)}
                    disabled={actionLoading}
                    className="w-full py-2 px-4 bg-white border border-[#DDE5D1] hover:bg-[#FAF8F3] text-[#57635A] hover:text-red-700 font-semibold rounded-xl transition text-xs cursor-pointer"
                  >
                    Decline Invitation
                  </button>
                </div>
              </div>
            ) : (
              /* Unauthenticated Visitor Actions */
              <div className="space-y-4">
                <div className="p-3.5 bg-[#FAF8F3] border border-[#DDE5D1] rounded-xl text-xs text-[#57635A] leading-relaxed">
                  Sign in with the email address where you received this invitation to join <strong className="text-[#202521]">{preview.circleName}</strong>.
                </div>

                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={handleGoToAuth}
                    className="w-full py-2.5 px-4 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-bold rounded-xl transition text-xs shadow-xs cursor-pointer"
                  >
                    Sign In to Accept Invitation
                  </button>

                  <button
                    type="button"
                    onClick={handleGoToAuth}
                    className="w-full py-2.5 px-4 bg-white border border-[#DDE5D1] hover:bg-[#FAF8F3] text-[#202521] font-medium rounded-xl transition text-xs cursor-pointer"
                  >
                    Create Account
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsDeclineModalOpen(true)}
                    className="w-full py-2 text-xs text-[#57635A] hover:text-red-700 transition font-medium mt-1 cursor-pointer"
                  >
                    Decline this invitation
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Back link */}
        <div className="text-center mt-6">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-xs text-slate-500 hover:text-slate-700 transition font-medium"
          >
            ← Return to Kinova Home
          </button>
        </div>
      </div>

      {/* Decline Confirmation Modal */}
      <DeclineInvitationModal
        isOpen={isDeclineModalOpen}
        circleName={preview.circleName}
        role={preview.role}
        onClose={() => setIsDeclineModalOpen(false)}
        onConfirm={handleConfirmDecline}
      />
    </div>
  );
}
