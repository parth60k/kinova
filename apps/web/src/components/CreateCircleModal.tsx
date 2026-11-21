import { useState, useEffect, useRef } from 'react';
import { CreateCircleSchema } from '@kinova/shared';
import { useCircle } from '../contexts/CircleContext';

interface CreateCircleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (circleId: string) => void;
}

export default function CreateCircleModal({
  isOpen,
  onClose,
  onSuccess,
}: CreateCircleModalProps) {
  const { createCircle } = useCircle();
  const [name, setName] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [loading, setLoading] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{
    name?: string;
    recipientName?: string;
  }>({});
  const [serverError, setServerError] = useState<string | null>(null);

  const nameInputRef = useRef<HTMLInputElement>(null);

  // Focus first input on open and reset fields
  useEffect(() => {
    if (isOpen) {
      setName('');
      setRecipientName('');
      setValidationErrors({});
      setServerError(null);
      setLoading(false);
      setTimeout(() => nameInputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Handle Escape key to close modal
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
    setServerError(null);

    // Validate inputs using shared schema
    const parsed = CreateCircleSchema.safeParse({
      name: name.trim(),
      recipientName: recipientName.trim(),
    });

    if (!parsed.success) {
      const fieldErrors: { name?: string; recipientName?: string } = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as 'name' | 'recipientName';
        if (field && !fieldErrors[field]) {
          fieldErrors[field] = issue.message;
        }
      }
      setValidationErrors(fieldErrors);
      return;
    }

    setValidationErrors({});
    setLoading(true);

    try {
      const result = await createCircle(parsed.data);
      onClose();
      if (onSuccess) {
        onSuccess(result.circle.id);
      }
    } catch (err: any) {
      setServerError(err?.message || 'Failed to create care circle. Please try again.');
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
      aria-labelledby="create-circle-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-100">
          <div>
            <h3 id="create-circle-title" className="text-lg font-semibold text-slate-800">
              Create a Care Circle
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Set up a private space to coordinate care with family and caregivers.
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

        {/* Server Error Notice */}
        {serverError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {serverError}
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="circle-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Circle Name
            </label>
            <input
              ref={nameInputRef}
              id="circle-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (validationErrors.name) {
                  setValidationErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              placeholder="e.g. Grandma Rose's Care Circle"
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
            <label htmlFor="recipient-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Care Recipient Name
            </label>
            <input
              id="recipient-name"
              type="text"
              value={recipientName}
              onChange={(e) => {
                setRecipientName(e.target.value);
                if (validationErrors.recipientName) {
                  setValidationErrors((prev) => ({ ...prev, recipientName: undefined }));
                }
              }}
              placeholder="e.g. Rose Johnson"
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
            <p className="text-[11px] text-slate-400 mt-1">
              The family member or loved one receiving care.
            </p>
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
              {loading ? 'Creating...' : 'Create Circle'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
