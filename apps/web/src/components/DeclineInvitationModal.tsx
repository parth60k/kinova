import { useState, useEffect } from 'react';
import type { InvitableRole, CircleRole } from '@kinova/shared';
import { getRoleBadge } from './CircleSwitcher';

interface DeclineInvitationModalProps {
  isOpen: boolean;
  circleName: string;
  role?: InvitableRole | CircleRole;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export default function DeclineInvitationModal({
  isOpen,
  circleName,
  role,
  onClose,
  onConfirm,
}: DeclineInvitationModalProps) {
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

  if (!isOpen) return null;

  const roleBadge = role ? getRoleBadge(role as CircleRole) : null;

  async function handleDecline() {
    setLoading(true);
    setError(null);

    try {
      await onConfirm();
    } catch (err: any) {
      setError(err?.message || 'Failed to decline invitation. Please try again.');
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
      aria-labelledby="decline-invitation-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 mb-4 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center text-lg shrink-0">
            ✉️
          </div>
          <div>
            <h3 id="decline-invitation-title" className="text-base font-bold text-slate-800">
              Decline Circle Invitation
            </h3>
            <p className="text-xs text-slate-500">
              Care circle: {circleName}
            </p>
          </div>
        </div>

        {/* Information box */}
        <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl mb-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-700">
                Care Circle: <span className="text-slate-900 font-bold">{circleName}</span>
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Status: Pending invitation
              </p>
            </div>
            {roleBadge && (
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded border shrink-0 ${roleBadge.className}`}
              >
                {roleBadge.label}
              </span>
            )}
          </div>
        </div>

        {/* Notice */}
        <p className="text-xs text-slate-600 leading-relaxed mb-4">
          Are you sure you want to decline this invitation? Declining is permanent. This invitation link will no longer be usable, and you will not join this care circle.
        </p>

        {/* Error message */}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
            <span className="shrink-0 mt-0.5">⚠️</span>
            <span>{error}</span>
          </div>
        )}

        {/* Action buttons */}
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 disabled:opacity-50 transition"
          >
            Keep Invitation
          </button>
          <button
            type="button"
            onClick={handleDecline}
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:bg-red-400 rounded-xl transition flex items-center gap-1.5 shadow-xs"
          >
            {loading ? (
              <>
                <svg className="animate-spin h-3.5 w-3.5" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span>Declining...</span>
              </>
            ) : (
              <span>Decline Invitation</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
