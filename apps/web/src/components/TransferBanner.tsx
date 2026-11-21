import { useState } from 'react';
import type { OwnershipTransferOffer } from '@kinova/shared';
import { api } from '../lib/api';
import { useCircle } from '../contexts/CircleContext';
import { formatCircleDate } from './CircleOverview';
import ReauthModal from './ReauthModal';
import CancelTransferModal from './CancelTransferModal';
import RejectTransferModal from './RejectTransferModal';

interface TransferBannerProps {
  pendingTransfer: OwnershipTransferOffer | null | undefined;
  currentUserId: string | null;
  circleId: string;
  circleName: string;
  canInitiateTransfer?: boolean;
  canAcceptTransfer?: boolean;
  isClosed?: boolean;
  onSuccess?: () => Promise<void> | void;
}

export function calculateHoursRemaining(expiresAt: string): {
  isExpired: boolean;
  hoursRemaining: number;
} {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  const isExpired = diffMs <= 0;
  const hoursRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60)));
  return { isExpired, hoursRemaining };
}

export default function TransferBanner({
  pendingTransfer,
  currentUserId,
  circleId,
  circleName,
  canInitiateTransfer = false,
  canAcceptTransfer = false,
  isClosed = false,
  onSuccess,
}: TransferBannerProps) {
  const { refreshCircles, refreshCircleDetails } = useCircle();

  const [isReauthOpen, setIsReauthOpen] = useState(false);
  const [isCancelOpen, setIsCancelOpen] = useState(false);
  const [isRejectOpen, setIsRejectOpen] = useState(false);

  if (!pendingTransfer || pendingTransfer.status !== 'PENDING') {
    return null;
  }

  // If the circle is closed, actions are disabled
  if (isClosed) {
    return (
      <div className="mb-6 p-4 bg-slate-50 border border-slate-200 rounded-2xl flex items-center gap-3 text-xs text-slate-700">
        <span className="text-lg">📁</span>
        <div>
          <span className="font-bold">Archived Circle:</span> An ownership transfer offer is on record, but this care circle has been closed. Administrative transfers cannot be modified on archived circles.
        </div>
      </div>
    );
  }

  const { isExpired, hoursRemaining } = calculateHoursRemaining(pendingTransfer.expiresAt);

  // Exact matching against internal database IDs with capability fallback
  const isDirectProposedOwner = Boolean(currentUserId && pendingTransfer.proposedOwnerId === currentUserId);
  const isDirectCurrentOwner = Boolean(currentUserId && pendingTransfer.currentOwnerId === currentUserId);

  const isProposedRecipient = Boolean(
    isDirectProposedOwner || (!isDirectCurrentOwner && canAcceptTransfer && !canInitiateTransfer)
  );
  const isCurrentOwner = Boolean(isDirectCurrentOwner || canInitiateTransfer);

  const proposedName =
    pendingTransfer.proposedOwner?.displayName ||
    pendingTransfer.proposedOwner?.email ||
    'Family Member';

  // Handle accepting ownership with verified single-use proof
  async function handleConfirmAccept(reauthToken: string) {
    if (!pendingTransfer) return;
    await api.transfers.accept(
      circleId,
      { transferId: pendingTransfer.id },
      reauthToken
    );
    // Refresh both circle list and circle details to synchronize role change immediately
    await refreshCircles();
    await refreshCircleDetails();
    if (onSuccess) {
      await onSuccess();
    }
  }

  // Handle rejecting ownership
  async function handleConfirmReject() {
    if (!pendingTransfer) return;
    await api.transfers.reject(circleId, {
      transferId: pendingTransfer.id,
    });
    await refreshCircleDetails();
    if (onSuccess) {
      await onSuccess();
    }
  }

  // Handle cancelling transfer
  async function handleConfirmCancel() {
    if (!pendingTransfer) return;
    await api.transfers.cancel(circleId, {
      transferId: pendingTransfer.id,
    });
    await refreshCircleDetails();
    if (onSuccess) {
      await onSuccess();
    }
  }

  // If expired, show informative banner
  if (isExpired) {
    return (
      <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-xl">⚠️</span>
          <div>
            <h4 className="text-xs font-bold text-amber-900">
              Ownership Transfer Offer Expired
            </h4>
            <p className="text-xs text-amber-700 mt-0.5">
              The ownership transfer offer expired on {formatCircleDate(pendingTransfer.expiresAt)}.
            </p>
          </div>
        </div>
        {isCurrentOwner && (
          <button
            type="button"
            onClick={refreshCircleDetails}
            className="text-xs font-semibold px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-xl transition"
          >
            Refresh
          </button>
        )}
      </div>
    );
  }

  // Case 1: Proposed Recipient Banner
  if (isProposedRecipient) {
    return (
      <>
        <div className="mb-6 p-5 bg-gradient-to-r from-purple-50 via-indigo-50 to-blue-50 border border-purple-200 rounded-2xl shadow-xs animate-in fade-in duration-200">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-purple-600 text-white flex items-center justify-center text-xl shrink-0 shadow-xs">
                👑
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-bold text-purple-950">
                    Ownership Transfer Offered
                  </h4>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full border border-purple-200">
                    Action Required
                  </span>
                </div>
                <p className="text-xs text-purple-900 mt-1 leading-relaxed">
                  The Owner has offered you primary ownership of <strong>{circleName}</strong>. Accepting gives you full administrative authority over members, settings, and care coordination.
                </p>
                <p className="text-[11px] text-purple-700/80 mt-1.5 font-medium">
                  Offer expires in {hoursRemaining} hour{hoursRemaining === 1 ? '' : 's'} ({formatCircleDate(pendingTransfer.expiresAt)}).
                </p>
              </div>
            </div>

            {/* Actions for recipient */}
            <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setIsRejectOpen(true)}
                className="flex-1 sm:flex-none px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl transition"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => setIsReauthOpen(true)}
                className="flex-1 sm:flex-none px-4 py-2 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-xl transition shadow-xs flex items-center justify-center gap-1.5"
              >
                <span>Accept Ownership</span>
              </button>
            </div>
          </div>
        </div>

        {/* Reauth Modal for recipient */}
        <ReauthModal
          isOpen={isReauthOpen}
          title="Confirm Ownership Transfer"
          description={`Please verify your account password to confirm that you accept ownership of ${circleName}. Your role will immediately become Owner.`}
          actionButtonText="Verify & Accept Ownership"
          onClose={() => setIsReauthOpen(false)}
          onSuccess={handleConfirmAccept}
        />

        {/* Reject Confirmation Modal */}
        <RejectTransferModal
          isOpen={isRejectOpen}
          circleName={circleName}
          onClose={() => setIsRejectOpen(false)}
          onConfirm={handleConfirmReject}
        />
      </>
    );
  }

  // Case 2: Current Owner Banner
  if (isCurrentOwner) {
    return (
      <>
        <div className="mb-6 p-4 bg-purple-50/70 border border-purple-200 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center text-lg shrink-0">
              ⏳
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-bold text-purple-950">
                  Ownership Transfer Pending
                </h4>
                <span className="text-[10px] font-semibold px-2 py-0.5 bg-purple-100 text-purple-700 rounded-full border border-purple-200">
                  Pending Acceptance
                </span>
              </div>
              <p className="text-xs text-purple-900 mt-0.5">
                You offered ownership to <strong>{proposedName}</strong>. Offer expires in {hoursRemaining} hour{hoursRemaining === 1 ? '' : 's'} ({formatCircleDate(pendingTransfer.expiresAt)}).
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsCancelOpen(true)}
            className="w-full sm:w-auto px-3.5 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-xl transition shrink-0"
          >
            Cancel Offer
          </button>
        </div>

        {/* Cancel Modal */}
        <CancelTransferModal
          isOpen={isCancelOpen}
          circleName={circleName}
          proposedOwnerName={proposedName}
          onClose={() => setIsCancelOpen(false)}
          onConfirm={handleConfirmCancel}
        />
      </>
    );
  }

  // Case 3: Other Members (Read-only notice, no unauthorized actions)
  return (
    <div className="mb-6 p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-center gap-3">
      <span className="text-slate-500">ℹ️</span>
      <p className="text-xs text-slate-600">
        An ownership transition is currently pending for this care circle.
      </p>
    </div>
  );
}
