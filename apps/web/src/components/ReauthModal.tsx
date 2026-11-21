import { useState, useEffect, useRef } from 'react';
import { api, ApiError } from '../lib/api';

interface ReauthModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  actionButtonText?: string;
  onClose: () => void;
  onSuccess: (reauthToken: string) => Promise<void>;
}

export default function ReauthModal({
  isOpen,
  title,
  description,
  actionButtonText = 'Confirm & Continue',
  onClose,
  onSuccess,
}: ReauthModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPassword('');
      setError(null);
      setLoading(false);
    }
  }, [isOpen]);

  // Clean up timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, []);

  // Handle retry countdown
  useEffect(() => {
    if (retryAfter !== null && retryAfter > 0) {
      timerRef.current = setInterval(() => {
        setRetryAfter((prev) => {
          if (prev === null || prev <= 1) {
            if (timerRef.current) clearInterval(timerRef.current);
            return null;
          }
          return prev - 1;
        });
      }, 1000);

      return () => {
        if (timerRef.current) clearInterval(timerRef.current);
      };
    }
  }, [retryAfter]);

  // Handle Escape key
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
    if (!password || loading || retryAfter !== null) return;

    setLoading(true);
    setError(null);

    // Memory-only variable for the single-use cryptographic token
    let ephemeralToken: string | null = null;

    try {
      // 1. Authenticate with password to get single-use reauth proof
      const reauthRes = await api.auth.reauthenticate(password, 'ownership_transfer');
      ephemeralToken = reauthRes.data.reauthToken;

      // 2. Clear password from memory immediately
      setPassword('');

      // 3. Immediately invoke the sensitive action with the single-use token
      await onSuccess(ephemeralToken);

      // 4. Close modal on success
      onClose();
    } catch (err: unknown) {
      // Always discard the ephemeral token immediately on failure to prevent reuse
      ephemeralToken = null;

      if (err instanceof ApiError) {
        if (err.status === 429 || err.code === 'TOO_MANY_REQUESTS') {
          const waitSeconds = err.retryAfter || 900;
          setRetryAfter(waitSeconds);
          setError(
            `Too many failed attempts. Please wait ${Math.ceil(waitSeconds / 60)} minutes before trying again.`
          );
        } else if (err.status === 401 || err.code === 'INVALID_CREDENTIALS') {
          setError('Incorrect password. Please verify your credentials and try again.');
        } else if (
          err.code === 'REAUTH_PROOF_ALREADY_USED' ||
          err.code === 'INVALID_REAUTH_PROOF' ||
          err.code === 'REAUTH_REQUIRED'
        ) {
          setError('Re-authentication proof expired or already used. Please enter your password again.');
        } else if (err.code === 'TRANSFER_OFFER_EXPIRED') {
          setError('This ownership transfer offer has expired.');
        } else if (err.code === 'TRANSFER_OFFER_NOT_PENDING') {
          setError('This ownership transfer offer is no longer pending.');
        } else if (err.code === 'CIRCLE_CLOSED') {
          setError('This care circle has been closed.');
        } else {
          setError(err.message || 'Operation failed. Please try again.');
        }
      } else {
        setError((err as any)?.message || 'An unexpected error occurred. Please try again.');
      }
    } finally {
      // Ensure token is discarded from memory
      ephemeralToken = null;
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
      aria-labelledby="reauth-modal-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center gap-3 pb-4 mb-4 border-b border-slate-100">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center text-lg shrink-0">
            🔒
          </div>
          <div>
            <h3 id="reauth-modal-title" className="text-base font-bold text-slate-800">
              {title}
            </h3>
            <p className="text-xs text-slate-500">Security Verification</p>
          </div>
        </div>

        {/* Description */}
        <p className="text-xs text-slate-600 leading-relaxed mb-4">{description}</p>

        {/* Rate limit warning banner */}
        {retryAfter !== null && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl mb-4 text-xs text-amber-800 flex items-center gap-2">
            <span>⏱️</span>
            <span>
              Rate limit active. Try again in{' '}
              <strong className="font-semibold">
                {Math.floor(retryAfter / 60)}:{(retryAfter % 60).toString().padStart(2, '0')}
              </strong>
            </span>
          </div>
        )}

        {/* Error message */}
        {error && retryAfter === null && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl mb-4 text-xs text-red-700 flex items-start gap-2">
            <span className="shrink-0 mt-0.5">⚠️</span>
            <span>{error}</span>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="reauth-password"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Account Password
            </label>
            <div className="relative">
              <input
                id="reauth-password"
                type={showPassword ? 'text' : 'password'}
                required
                disabled={loading || retryAfter !== null}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your account password"
                className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-transparent transition pr-10 disabled:bg-slate-50 disabled:text-slate-400"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-medium"
                tabIndex={-1}
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Re-authentication protects care circles against unauthorized administrative transfers.
            </p>
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-2">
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
              disabled={loading || !password || retryAfter !== null}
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
                  <span>Verifying...</span>
                </>
              ) : (
                <span>{actionButtonText}</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
