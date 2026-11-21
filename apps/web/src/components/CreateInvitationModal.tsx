import { useState, useEffect, useRef } from 'react';
import { InviteMemberSchema, type InvitableRole, type CircleInvitation } from '@kinova/shared';
import { getRoleBadge } from './CircleSwitcher';
import { formatCircleDate } from './CircleOverview';

interface CreateInvitationModalProps {
  isOpen: boolean;
  circleName: string;
  onClose: () => void;
  onConfirm: (input: { email: string; role: InvitableRole }) => Promise<{
    invitation: CircleInvitation;
    token: string;
  }>;
}

const INVITATION_ROLES: { role: InvitableRole; label: string; description: string }[] = [
  {
    role: 'FAMILY_MEMBER',
    label: 'Family Member',
    description: 'Full caregiver access. Can view caregiver roster and participate in family care discussions.',
  },
  {
    role: 'HELPER',
    label: 'Care Helper',
    description: 'Assists with specific caregiving duties. Member directory is kept confidential.',
  },
  {
    role: 'RECIPIENT',
    label: 'Care Recipient',
    description: 'The person receiving care. Has visibility into their care circle and caregiver team.',
  },
];

export default function CreateInvitationModal({
  isOpen,
  circleName,
  onClose,
  onConfirm,
}: CreateInvitationModalProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InvitableRole>('FAMILY_MEMBER');
  const [loading, setLoading] = useState(false);
  const [validationErrors, setValidationErrors] = useState<{ email?: string; role?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);

  // Success view state after invitation token generation
  const [createdResult, setCreatedResult] = useState<{
    invitation: CircleInvitation;
    token: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const emailInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setEmail('');
      setRole('FAMILY_MEMBER');
      setValidationErrors({});
      setServerError(null);
      setLoading(false);
      setCreatedResult(null);
      setCopied(false);
      setTimeout(() => emailInputRef.current?.focus(), 50);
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setServerError(null);

    const parsed = InviteMemberSchema.safeParse({
      email: email.trim().toLowerCase(),
      role,
    });

    if (!parsed.success) {
      const fieldErrors: { email?: string; role?: string } = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as 'email' | 'role';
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
      const result = await onConfirm(parsed.data);
      setCreatedResult(result);
    } catch (err: any) {
      setServerError(err?.message || 'Failed to create invitation. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function handleCopyLink() {
    if (!createdResult) return;
    const inviteUrl = `${window.location.origin}/invite/${createdResult.token}`;
    navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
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
      aria-labelledby="create-invitation-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden">
        {createdResult ? (
          /* Success Screen with Copyable Invite Link */
          <div className="text-center py-2">
            <div className="w-12 h-12 rounded-full bg-teal-50 border border-teal-100 text-teal-600 flex items-center justify-center text-xl mx-auto mb-3">
              ✉️
            </div>
            <h3 className="text-base font-bold text-slate-800">
              Invitation Created Successfully
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              An invitation has been generated for{' '}
              <span className="font-semibold text-slate-700">{createdResult.invitation.email}</span>.
            </p>

            <div className="my-4 p-3 bg-slate-50 border border-slate-200/80 rounded-xl text-left text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Invited Role:</span>
                <span className="font-semibold text-slate-700">
                  {getRoleBadge(createdResult.invitation.role).label}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Expiration:</span>
                <span className="font-semibold text-slate-700">
                  {formatCircleDate(createdResult.invitation.expiresAt)}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 mb-4 leading-relaxed">
              Share this single-use link with the invitee. The token is secure and not saved in browser storage.
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className="flex-1 py-2 text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>{copied ? '✅' : '📋'}</span>
                <span>{copied ? 'Link Copied to Clipboard!' : 'Copy Invitation Link'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl transition cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* Invitation Form Screen */
          <>
            {/* Header */}
            <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-100">
              <div>
                <h3 id="create-invitation-title" className="text-base font-bold text-slate-800">
                  Invite to Care Circle
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Send a secure invite to join {circleName}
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

            {/* Error Notice */}
            {serverError && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                {serverError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="invite-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Recipient Email Address
                </label>
                <input
                  ref={emailInputRef}
                  id="invite-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (validationErrors.email) {
                      setValidationErrors((prev) => ({ ...prev, email: undefined }));
                    }
                  }}
                  placeholder="e.g. caregiver@example.com"
                  disabled={loading}
                  className={`w-full px-3.5 py-2 text-sm rounded-xl border transition outline-none ${
                    validationErrors.email
                      ? 'border-red-300 focus:border-red-500 bg-red-50/20'
                      : 'border-slate-300 focus:border-teal-500 focus:ring-2 focus:ring-teal-100'
                  }`}
                />
                {validationErrors.email && (
                  <p className="text-xs text-red-600 mt-1 font-medium">{validationErrors.email}</p>
                )}
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Select Member Role
                </label>
                {INVITATION_ROLES.map(({ role: r, label, description }) => {
                  const isSelected = role === r;
                  const badge = getRoleBadge(r);
                  return (
                    <label
                      key={r}
                      className={`block p-3 rounded-xl border transition cursor-pointer ${
                        isSelected
                          ? 'border-teal-500 bg-teal-50/40 ring-1 ring-teal-500/20'
                          : 'border-slate-200 hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="invite-role"
                            value={r}
                            checked={isSelected}
                            onChange={() => setRole(r)}
                            disabled={loading}
                            className="text-teal-600 focus:ring-teal-500 h-4 w-4"
                          />
                          <span className="text-xs font-bold text-slate-800">{label}</span>
                        </div>
                        <span className={`text-[10px] font-semibold px-1.5 py-0.2 rounded border ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 pl-6 leading-relaxed">
                        {description}
                      </p>
                    </label>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-400 leading-relaxed">
                Invitations expire automatically after 7 days. The invitee must verify their email to join.
              </p>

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
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl shadow-xs transition flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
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
                  {loading ? 'Creating...' : 'Create Invitation'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
