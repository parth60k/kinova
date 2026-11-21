import { useState, useEffect } from 'react';

interface RejectTransferModalProps {
  isOpen: boolean;
  circleName: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export default function RejectTransferModal({
  isOpen,
  circleName,
  onClose,
  onConfirm,
}: RejectTransferModalProps) {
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

  async function handleReject() {
    setLoading(true);
    setError(null);

    try {
      await onConfirm();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to decline ownership transfer. Please try again.');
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
      aria-labelledby="reject-transfer-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 mb-4 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center text-lg shrink-0">
            ✋
          </div>
          <div>
            <h3 id="reject-transfer-title" className="text-base font-bold text-slate-800">
              Decline Ownership Offer
            </h3>
            <p className="text-xs text-slate-500">Care circle: {circleName}</p>
          </div>
        </div>

        {/* Notice */}
        <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl mb-4 text-xs text-slate-700 leading-relaxed">
          <p>
            Are you sure you want to decline the offer to become Owner of <strong>{circleName}</strong>?
          </p>
          <p className="mt-1.5 text-slate-500">
            You will continue as a Family Member with your current permissions. The existing Owner will retain administrative control of this care circle.
          </p>
        </div>

        {/* Error */}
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
            Keep Offer
          </button>
          <button
            type="button"
            onClick={handleReject}
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-slate-700 hover:bg-slate-800 disabled:bg-slate-400 rounded-xl transition flex items-center gap-1.5 shadow-xs"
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
              <span>Decline Ownership</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
