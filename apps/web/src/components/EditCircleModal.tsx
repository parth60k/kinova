import { useState, useEffect, useRef } from 'react';
import { useCircle } from '../contexts/CircleContext';

interface EditCircleModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function EditCircleModal({ isOpen, onClose }: EditCircleModalProps) {
  const { currentCircle, updateCircle } = useCircle();
  const [name, setName] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [loading, setLoading] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{
    name?: string;
    recipientName?: string;
  }>({});
  const [serverError, setServerError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen && currentCircle) {
      setName(currentCircle.name);
      setRecipientName(currentCircle.recipientName);
      setValidationErrors({});
      setServerError(null);
      setLoading(false);
      setTimeout(() => nameInputRef.current?.focus(), 50);
    }
  }, [isOpen, currentCircle]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !loading) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen || !currentCircle) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);

    const trimmedName = name.trim();
    const trimmedRecipient = recipientName.trim();

    const errors: { name?: string; recipientName?: string } = {};
    if (trimmedName.length < 2) {
      errors.name = 'Circle name must be at least 2 characters';
    } else if (trimmedName.length > 100) {
      errors.name = 'Circle name cannot exceed 100 characters';
    }

    if (trimmedRecipient.length < 1) {
      errors.recipientName = 'Recipient name is required';
    } else if (trimmedRecipient.length > 100) {
      errors.recipientName = 'Recipient name cannot exceed 100 characters';
    }

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      return;
    }

    setValidationErrors({});
    setLoading(true);

    try {
      await updateCircle({
        name: trimmedName,
        recipientName: trimmedRecipient,
      });
      onClose();
    } catch (err: any) {
      setServerError(err?.message || 'Failed to update circle details');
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
      aria-labelledby="edit-circle-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-100">
          <div>
            <h3 id="edit-circle-title" className="text-lg font-semibold text-slate-800">
              Edit Care Circle Details
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Update circle and care recipient names.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 transition disabled:opacity-50"
            aria-label="Close dialog"
          >
            ✕
          </button>
        </div>

        {/* Server Error Alert */}
        {serverError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {serverError}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="edit-circle-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Circle Name
            </label>
            <input
              ref={nameInputRef}
              id="edit-circle-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (validationErrors.name) {
                  setValidationErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              disabled={loading}
              maxLength={100}
              className={`w-full px-3.5 py-2 text-sm rounded-xl border transition outline-none ${
                validationErrors.name
                  ? 'border-red-300 focus:border-red-500 bg-red-50/20'
                  : 'border-slate-300 focus:border-teal-500 focus:ring-2 focus:ring-teal-100'
              }`}
            />
            {validationErrors.name && (
              <p className="text-xs text-red-600 mt-1 font-medium">{validationErrors.name}</p>
            )}
          </div>

          <div>
            <label htmlFor="edit-recipient-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Care Recipient Name
            </label>
            <input
              id="edit-recipient-name"
              type="text"
              value={recipientName}
              onChange={(e) => {
                setRecipientName(e.target.value);
                if (validationErrors.recipientName) {
                  setValidationErrors((prev) => ({ ...prev, recipientName: undefined }));
                }
              }}
              disabled={loading}
              maxLength={100}
              className={`w-full px-3.5 py-2 text-sm rounded-xl border transition outline-none ${
                validationErrors.recipientName
                  ? 'border-red-300 focus:border-red-500 bg-red-50/20'
                  : 'border-slate-300 focus:border-teal-500 focus:ring-2 focus:ring-teal-100'
              }`}
            />
            {validationErrors.recipientName && (
              <p className="text-xs text-red-600 mt-1 font-medium">{validationErrors.recipientName}</p>
            )}
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-3 mt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl shadow-xs transition flex items-center gap-2 disabled:opacity-60"
            >
              {loading && (
                <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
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
              {loading ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
