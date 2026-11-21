import { useState, useEffect } from 'react';
import type { CircleRole, InvitableRole } from '@kinova/shared';
import { getRoleBadge } from './CircleSwitcher';
import { getRoleDescription } from './CircleOverview';

interface MemberToChange {
  id: string;
  displayName: string;
  role: CircleRole;
  email?: string;
}

interface ChangeRoleModalProps {
  isOpen: boolean;
  member: MemberToChange | null;
  circleName: string;
  onClose: () => void;
  onConfirm: (memberId: string, newRole: InvitableRole) => Promise<void>;
}

const AVAILABLE_ROLES: { role: InvitableRole; label: string; summary: string }[] = [
  {
    role: 'FAMILY_MEMBER',
    label: 'Family Member',
    summary: 'Full family care access. Can view caregiver roster and eligible for ownership transfer.',
  },
  {
    role: 'HELPER',
    label: 'Helper',
    summary: 'Assigned care duties only. Member directory is kept private.',
  },
  {
    role: 'RECIPIENT',
    label: 'Care Recipient',
    summary: 'The person receiving care. Views caregiver roster and personal access records.',
  },
];

export default function ChangeRoleModal({
  isOpen,
  member,
  circleName,
  onClose,
  onConfirm,
}: ChangeRoleModalProps) {
  const [selectedRole, setSelectedRole] = useState<InvitableRole>('FAMILY_MEMBER');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && member) {
      setError(null);
      setLoading(false);
      // Pre-select current role if invitable, else default to FAMILY_MEMBER
      if (member.role !== 'OWNER') {
        setSelectedRole(member.role as InvitableRole);
      } else {
        setSelectedRole('FAMILY_MEMBER');
      }
    }
  }, [isOpen, member]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !loading) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen || !member) return null;

  const currentRoleBadge = getRoleBadge(member.role);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!member) return;

    if (selectedRole === member.role) {
      onClose();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      await onConfirm(member.id, selectedRole);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update member role. Please try again.');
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
      aria-labelledby="change-role-title"
    >
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-6 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-slate-100">
          <div>
            <h3 id="change-role-title" className="text-base font-bold text-slate-800">
              Change Member Role
            </h3>
            <p className="text-xs text-slate-500">
              Update care permissions in {circleName}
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

        {/* Member preview card */}
        <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl mb-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-800 truncate">
              {member.displayName}
            </p>
            {member.email && (
              <p className="text-xs text-slate-500 truncate">{member.email}</p>
            )}
          </div>
          <div className="text-right shrink-0">
            <span className="text-[10px] text-slate-400 block mb-0.5">Current Role</span>
            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${currentRoleBadge.className}`}>
              {currentRoleBadge.label}
            </span>
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Select New Role
            </label>
            {AVAILABLE_ROLES.map(({ role, label, summary }) => {
              const isSelected = selectedRole === role;
              const badge = getRoleBadge(role);
              return (
                <label
                  key={role}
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
                        name="member-role"
                        value={role}
                        checked={isSelected}
                        onChange={() => setSelectedRole(role)}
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
                    {summary}
                  </p>
                </label>
              );
            })}
          </div>

          <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl text-[11px] text-slate-400 leading-relaxed">
            Note: The Owner role cannot be assigned directly. Ownership requires a formal transfer offer.
          </div>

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
              {loading ? 'Saving...' : 'Update Role'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
