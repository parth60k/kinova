import { useState, useEffect } from 'react';
import type { CircleMemberSummary, CircleMember } from '@kinova/shared';
import { api, ApiError } from '../lib/api';

interface InitiateTransferModalProps {
  isOpen: boolean;
  circleId: string;
  circleName: string;
  members: (CircleMemberSummary | CircleMember)[];
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

export function isEligibleForTransfer(member: any): boolean {
  if (member.role !== 'FAMILY_MEMBER') return false;
  if (member.identityType === 'WHATSAPP_ONLY') return false;
  const userId = member.userId || member.user_id || member.user?.id;
  if (!userId) return false;
  return true;
}

export function getMemberUserId(member: any): string | null {
  return member.userId || member.user_id || member.user?.id || null;
}

export default function InitiateTransferModal({
  isOpen,
  circleId,
  circleName,
  members,
  onClose,
  onSuccess,
}: InitiateTransferModalProps) {
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const eligibleMembers = members.filter(isEligibleForTransfer);

  useEffect(() => {
    if (isOpen) {
      setSelectedUserId(eligibleMembers.length > 0 ? getMemberUserId(eligibleMembers[0]) || '' : '');
      setConfirmed(false);
      setError(null);
      setLoading(false);
    }
  }, [isOpen, members]);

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedUserId || !confirmed || loading) return;

    setLoading(true);
    setError(null);

    try {
      await api.transfers.initiate(circleId, {
        proposedOwnerId: selectedUserId,
      });

      await onSuccess();
      onClose();
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.code === 'TRANSFER_ALREADY_PENDING') {
          setError('An ownership transfer offer is already pending for this circle.');
        } else if (err.code === 'PROPOSED_OWNER_NOT_ACTIVE_MEMBER') {
          setError('The selected member is no longer an active member of this circle.');
        } else if (err.code === 'PROPOSED_OWNER_MUST_BE_FAMILY_MEMBER') {
          setError('The proposed owner must hold the Family Member role.');
        } else if (err.code === 'WHATSAPP_ONLY_CANNOT_BE_OWNER') {
          setError('WhatsApp-only members cannot become circle Owners.');
        } else if (err.code === 'CIRCLE_CLOSED') {
          setError('Cannot transfer ownership of a closed care circle.');
        } else {
          setError(err.message || 'Failed to initiate ownership transfer.');
        }
      } else {
        setError((err as any)?.message || 'An unexpected error occurred.');
      }
    } finally {
      setLoading(false);
    }
  }

  const selectedMember = eligibleMembers.find(
    (m) => getMemberUserId(m) === selectedUserId
  );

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
      aria-labelledby="initiate-transfer-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg p-6 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 mb-4 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center text-lg shrink-0">
            👑
          </div>
          <div>
            <h3 id="initiate-transfer-title" className="text-base font-bold text-slate-800">
              Transfer Care Circle Ownership
            </h3>
            <p className="text-xs text-slate-500">Care circle: {circleName}</p>
          </div>
        </div>

        {eligibleMembers.length === 0 ? (
          <div className="space-y-4">
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-1.5">
              <p className="font-bold">No Eligible Family Members Found</p>
              <p className="leading-relaxed text-amber-700">
                Only active members with the <strong>Family Member</strong> role can receive circle ownership. Helpers and WhatsApp-only participants cannot become circle Owners.
              </p>
              <p className="leading-relaxed text-amber-700">
                You can invite a family member or update an existing member's role to Family Member first.
              </p>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Warning notice */}
            <div className="p-3.5 bg-purple-50/70 border border-purple-200/80 rounded-xl text-xs text-purple-900 leading-relaxed space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <span>⚠️</span>
                <span>Important Responsibility Change</span>
              </p>
              <p className="text-purple-800">
                Transferring ownership gives the recipient full administrative authority over this circle. Once accepted, your role will change to <strong>Family Member</strong> and you will no longer manage members, settings, or ownership.
              </p>
            </div>

            {/* Recipient selection */}
            <div>
              <label
                htmlFor="proposed-owner"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Select New Owner (Eligible Family Members)
              </label>
              <select
                id="proposed-owner"
                required
                disabled={loading}
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 transition bg-white"
              >
                {eligibleMembers.map((member) => {
                  const uid = getMemberUserId(member) || member.id;
                  const email = (member as any).user?.email;
                  return (
                    <option key={member.id} value={uid}>
                      {member.displayName || 'Family Member'} {email ? `(${email})` : ''}
                    </option>
                  );
                })}
              </select>
              <p className="text-[11px] text-slate-400 mt-1">
                The offer remains valid for 72 hours and requires the recipient's password verification to accept.
              </p>
            </div>

            {/* Confirmation checkbox */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700">
                <input
                  type="checkbox"
                  required
                  disabled={loading}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                />
                <span className="leading-relaxed">
                  I understand that offering ownership to{' '}
                  <strong>{selectedMember?.displayName || 'the selected member'}</strong> will change my role to Family Member once accepted, removing my owner privileges.
                </span>
              </label>
            </div>

            {/* Error display */}
            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
                <span className="shrink-0 mt-0.5">⚠️</span>
                <span>{error}</span>
              </div>
            )}

            {/* Action buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || !selectedUserId || !confirmed}
                className="px-4 py-2 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 disabled:bg-purple-300 rounded-xl transition flex items-center gap-1.5 shadow-xs"
              >
                {loading ? (
                  <>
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
                    <span>Initiating Transfer...</span>
                  </>
                ) : (
                  <span>Send Transfer Offer</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
