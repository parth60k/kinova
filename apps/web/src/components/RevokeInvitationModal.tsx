import { useState, useEffect } from 'react';
import type { CircleInvitation } from '@kinova/shared';
import { getRoleBadge } from './CircleSwitcher';
import { formatCircleDate } from './CircleOverview';

interface RevokeInvitationModalProps {
  isOpen: boolean;
  invitation: CircleInvitation | null;
  circleName: string;
  onClose: () => void;
  onConfirm: (invitationId: string) => Promise<void>;
}

export default function RevokeInvitationModal({
  isOpen,
  invitation,
  circleName,
  onClose,
  onConfirm,
}: RevokeInvitationModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setLoading(false);
    }
  }, [isOpen]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !loading) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen || !invitation) return null;

  const roleBadge = getRoleBadge(invitation.role);

  async function handleRevoke() {
    if (!invitation) return;
    setLoading(true);
    setError(null);

    try {
      await onConfirm(invitation.id);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke invitation. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="revoke-invitation-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 mb-4 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center text-lg shrink-0">
            ⚠️
          </div>
          <div>
            <h3 id="revoke-invitation-title" className="text-base font-bold text-slate-800">
              Revoke Circle Invitation
            </h3>
            <p className="text-xs text-slate-500">
              Cancel invitation for {circleName}
            </p>
          </div>
        </div>

        {/* Invitation preview card */}
        <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl mb-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-800 truncate">
                {invitation.email}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Expires {formatCircleDate(invitation.expiresAt)}
              </p>
            </div>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded border shrink-0 ${roleBadge.className}`}
            >
              Invited as {roleBadge.label}
            </span>
          </div>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed mb-4">
          Are you sure you want to revoke the invitation for{' '}
          <span className="font-semibold text-slate-800">{invitation.email}</span>?
          The invitation link will immediately become invalid and cannot be used to join this circle.
        </p>

        {/* Error Notice */}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleRevoke}
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl shadow-xs transition flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
          >
            {loading && (
              <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24">
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                  fill="none"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
            )}
            {loading ? 'Revoking...' : 'Revoke Invitation'}
          </button>
        </div>
      </div>
    </div>
  );
}
