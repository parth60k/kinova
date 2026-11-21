import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import type { CircleRole, CircleListItem, CircleDetailsResponse, IncomingInvitation, IncomingOwnershipTransfer } from '@kinova/shared';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api } from '../lib/api';
import { getRoleBadge } from './CircleSwitcher';
import CreateCircleModal from './CreateCircleModal';
import EditCircleModal from './EditCircleModal';
import TransferBanner from './TransferBanner';
import InitiateTransferModal from './InitiateTransferModal';
import IncomingInvitationsList from './IncomingInvitationsList';

export function getRoleDescription(role: CircleRole): string {
  switch (role) {
    case 'OWNER':
      return 'Primary administrative manager: manages members, invitations, settings, and ownership.';
    case 'FAMILY_MEMBER':
      return 'Family caregiver: views member roster, coordinates care, and eligible for ownership transfer.';
    case 'HELPER':
      return 'Assigned care helper: assists with care coordination; member directory is private.';
    case 'RECIPIENT':
      return 'Care recipient: views caregiver roster and personal access records.';
    default:
      return 'Circle participant.';
  }
}

export function formatCircleDate(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '—';
  }
}

export default function CircleOverview() {
  const {
    circles,
    currentCircle,
    currentCircleDetails,
    loading,
    detailsLoading,
    error,
    refreshCircleDetails,
    refreshCircles,
    selectCircle,
  } = useCircle();

  const { user } = useAuth();
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [incomingInvitations, setIncomingInvitations] = useState<IncomingInvitation[]>([]);
  const [incomingTransfers, setIncomingTransfers] = useState<IncomingOwnershipTransfer[]>([]);
  const [incomingLoading, setIncomingLoading] = useState(false);
  const [checkedNotice, setCheckedNotice] = useState<string | null>(null);

  const loadIncomingInvitations = useCallback(async () => {
    if (!user) return;
    setIncomingLoading(true);
    try {
      const res = await api.invitations.listIncoming();
      setIncomingInvitations(res.data || []);
    } catch {
      // Ignored if user not loaded or unconfirmed
    } finally {
      setIncomingLoading(false);
    }
  }, [user]);

  const loadIncomingTransfers = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.transfers.listIncoming();
      setIncomingTransfers(res.data || []);
    } catch {
      // Ignored if user not loaded or unconfirmed
    }
  }, [user]);

  useEffect(() => {
    loadIncomingInvitations();
    loadIncomingTransfers();
  }, [loadIncomingInvitations, loadIncomingTransfers]);

  async function handleRefresh() {
    setRefreshing(true);
    setCheckedNotice(null);
    try {
      await Promise.all([
        refreshCircleDetails(),
        loadIncomingInvitations(),
        loadIncomingTransfers(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCheckForInvitations() {
    setRefreshing(true);
    setCheckedNotice(null);
    try {
      await Promise.all([
        refreshCircles(),
        loadIncomingInvitations(),
        loadIncomingTransfers(),
      ]);
      setCheckedNotice('Checked for incoming invitations and ownership offers.');
    } finally {
      setRefreshing(false);
    }
  }

  // 1. Initial Loading Skeleton
  if (loading && circles.length === 0) {
    return (
      <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading circle overview">
        <div className="bg-white rounded-2xl shadow-xs border border-slate-200 p-6">
          <div className="h-6 bg-slate-200 rounded-md w-1/3 mb-3" />
          <div className="h-4 bg-slate-100 rounded-md w-1/2" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="h-24 bg-white rounded-2xl border border-slate-200 p-5" />
          <div className="h-24 bg-white rounded-2xl border border-slate-200 p-5" />
          <div className="h-24 bg-white rounded-2xl border border-slate-200 p-5" />
        </div>
      </div>
    );
  }

  // 2. Empty State: User has no circles
  if (!loading && circles.length === 0) {
    if (incomingInvitations.length > 0) {
      return (
        <div className="max-w-2xl mx-auto my-6 space-y-6">
          <div className="bg-white rounded-3xl shadow-xs border border-teal-200 p-6 sm:p-8">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-100 text-teal-600 flex items-center justify-center text-2xl shadow-xs shrink-0">
                📬
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-800">
                  Care Circle Invitations
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  You've been invited to join the following care circle{incomingInvitations.length > 1 ? 's' : ''}.
                  Accept to begin coordinating care.
                </p>
              </div>
            </div>

            <IncomingInvitationsList
              invitations={incomingInvitations}
              loading={incomingLoading}
              onUpdated={async () => {
                await loadIncomingInvitations();
                await refreshCircles();
              }}
            />
          </div>

          <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-6 text-center">
            <p className="text-xs text-slate-500 mb-3">
              Need to coordinate care for a loved one yourself?
            </p>
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="px-5 py-2 text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl transition inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span className="font-bold">+</span>
              <span>Create a New Care Circle</span>
            </button>
          </div>

          <CreateCircleModal
            isOpen={createModalOpen}
            onClose={() => setCreateModalOpen(false)}
          />
        </div>
      );
    }

    return (
      <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 sm:p-12 text-center max-w-2xl mx-auto my-6">
        <div className="w-16 h-16 rounded-2xl bg-teal-50 border border-teal-100 text-teal-600 flex items-center justify-center text-3xl mx-auto mb-4 shadow-xs">
          🏡
        </div>
        <h3 className="text-xl font-bold text-slate-800">
          Welcome to Kinova Care Coordination
        </h3>
        <p className="text-sm text-slate-500 mt-2 max-w-md mx-auto leading-relaxed">
          You are not currently part of any care circles. Create your first care circle to begin
          coordinating care with family members, caregivers, and medical helpers.
        </p>

        {checkedNotice && (
          <p className="text-xs text-teal-600 font-medium mt-3">{checkedNotice}</p>
        )}

        <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="w-full sm:w-auto px-6 py-2.5 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="text-base font-bold">+</span>
            <span>Create Care Circle</span>
          </button>
          <button
            type="button"
            onClick={handleCheckForInvitations}
            disabled={refreshing}
            className="w-full sm:w-auto px-4 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
            <span>{refreshing ? 'Checking...' : 'Check for Invitations'}</span>
          </button>
        </div>

        <CreateCircleModal
          isOpen={createModalOpen}
          onClose={() => setCreateModalOpen(false)}
        />
      </div>
    );
  }

  // 3. Circle Selected View
  const circle = currentCircleDetails?.circle || currentCircle;
  if (!circle) {
    return null;
  }

  const role = currentCircleDetails?.myRole || currentCircle?.myRole || 'HELPER';
  const roleBadge = getRoleBadge(role);
  const capabilities = currentCircleDetails?.capabilities;
  const members = currentCircleDetails?.members || [];
  const pendingInvitations = currentCircleDetails?.pendingInvitations || [];
  const pendingTransfer = currentCircleDetails?.pendingTransfer;
  const isClosed = circle.status === 'CLOSED';

  return (
    <div className="space-y-6">
      {/* Alerts & Notifications */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between gap-4 text-xs text-red-800">
          <div className="flex items-center gap-2">
            <span className="text-base">⚠️</span>
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="px-3 py-1 bg-white border border-red-200 text-red-700 font-semibold rounded-lg hover:bg-red-100/50 transition cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {isClosed && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-xs text-amber-900">
          <span className="text-lg">📁</span>
          <div>
            <span className="font-bold">Archived Care Circle:</span> This circle is closed. All records are
            preserved in read-only mode and modifications are disabled.
          </div>
        </div>
      )}

      {/* Pending Ownership Transfer Banner */}
      <TransferBanner
        pendingTransfer={pendingTransfer}
        currentUserId={currentCircleDetails?.myUserId || user?.id || null}
        circleId={circle.id}
        circleName={circle.name}
        canInitiateTransfer={capabilities?.canInitiateTransfer}
        canAcceptTransfer={capabilities?.canAcceptTransfer}
        isClosed={isClosed}
      />

      {/* Incoming Ownership Transfer Offers for Other Circles */}
      {incomingTransfers
        .filter((t) => t.circleId !== circle.id)
        .map((transfer) => (
          <div
            key={transfer.id}
            className="mb-4 p-4 bg-gradient-to-r from-purple-50 via-indigo-50 to-blue-50 border border-purple-200 rounded-2xl flex items-center justify-between gap-4 shadow-xs"
          >
            <div className="flex items-center gap-3">
              <span className="text-xl">👑</span>
              <div>
                <h4 className="text-xs font-bold text-purple-950">
                  Ownership Transfer Offered: {transfer.circleName}
                </h4>
                <p className="text-xs text-purple-800 mt-0.5">
                  <strong>{transfer.currentOwnerName}</strong> offered you primary ownership of <strong>{transfer.circleName}</strong>.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => selectCircle(transfer.circleId)}
              className="text-xs font-semibold px-3.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl transition cursor-pointer shrink-0 shadow-xs"
            >
              Review Offer &rarr;
            </button>
          </div>
        ))}

      {/* Incoming Care Circle Invitations Notice */}
      {incomingInvitations.length > 0 && (
        <div className="bg-gradient-to-r from-teal-50 to-blue-50 border border-teal-200 rounded-3xl p-5 shadow-xs">
          <div className="flex items-center justify-between pb-3 mb-3 border-b border-teal-200/60">
            <div className="flex items-center gap-2">
              <span className="text-xl">📬</span>
              <h3 className="text-sm font-bold text-teal-950">
                Incoming Care Circle Invitations ({incomingInvitations.length})
              </h3>
            </div>
            <Link
              to="/invitations"
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 underline"
            >
              View in Invitations &rarr;
            </Link>
          </div>
          <IncomingInvitationsList
            invitations={incomingInvitations}
            compact
            onUpdated={async () => {
              await loadIncomingInvitations();
              await refreshCircles();
            }}
          />
        </div>
      )}

      {/* Hero Summary Card */}
      <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-6 sm:p-8 relative overflow-hidden">
        {detailsLoading && (
          <div className="absolute top-3 right-3 flex items-center gap-1.5 text-xs text-teal-600 bg-teal-50 px-2.5 py-1 rounded-full border border-teal-100 animate-pulse">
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
            <span>Updating...</span>
          </div>
        )}

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap mb-2">
              <span
                className={`w-3 h-3 rounded-full shrink-0 ${
                  isClosed ? 'bg-slate-400' : 'bg-teal-500'
                }`}
                aria-hidden="true"
              />
              <h2 className="text-2xl font-bold text-slate-800 tracking-tight truncate">
                {circle.name}
              </h2>
              <span
                className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}
              >
                {roleBadge.label}
              </span>
              {isClosed && (
                <span className="text-xs uppercase font-bold px-2 py-0.5 bg-slate-200 text-slate-700 rounded-full">
                  Closed
                </span>
              )}
            </div>

            <p className="text-base text-slate-600">
              Care recipient:{' '}
              <span className="font-bold text-slate-900">{circle.recipientName}</span>
            </p>

            <p className="text-xs text-slate-400 mt-2">
              {getRoleDescription(role)}
            </p>
          </div>

          {/* Quick Actions for Authorized Roles */}
          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            {capabilities?.canInitiateTransfer && !isClosed && !pendingTransfer && (
              <button
                type="button"
                onClick={() => setTransferModalOpen(true)}
                className="px-4 py-2 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-xl transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>👑</span>
                <span>Transfer Ownership</span>
              </button>
            )}

            {capabilities?.canEditCircle && !isClosed && (
              <button
                type="button"
                onClick={() => setEditModalOpen(true)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>✏️</span>
                <span>Edit Details</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Refresh circle details"
            >
              <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Quick Metrics Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-8 pt-6 border-t border-slate-100 text-left">
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
              Active Members
            </span>
            <span className="text-lg font-bold text-slate-800 mt-0.5 block">
              {currentCircle?.memberCount ?? members.length}
            </span>
          </div>

          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
              Care Recipient
            </span>
            <span className="text-lg font-bold text-slate-800 mt-0.5 block truncate">
              {circle.recipientName}
            </span>
          </div>

          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
              Member Since
            </span>
            <span className="text-lg font-bold text-slate-800 mt-0.5 block">
              {formatCircleDate(currentCircle?.joinedAt)}
            </span>
          </div>

          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
              Pending Invites
            </span>
            <span className="text-lg font-bold text-slate-800 mt-0.5 block">
              {capabilities?.canManageMembers
                ? pendingInvitations.length
                : 'Owner Only'}
            </span>
          </div>
        </div>
      </div>

      {/* Two Column Section: Members Preview & Permissions Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Members Preview (2 columns on large) */}
        <div className="lg:col-span-2 bg-white rounded-3xl shadow-xs border border-[#DDE5D1] p-6">
          <div className="flex items-center justify-between pb-4 mb-4 border-b border-[#DDE5D1]/60">
            <div>
              <h3 className="font-serif text-lg font-normal text-[#073B2C]">Care Circle Team</h3>
              <p className="text-xs text-[#57635A] mt-0.5">
                {role === 'OWNER'
                  ? 'Full administrative directory of active members.'
                  : role === 'HELPER'
                  ? 'Assigned duties overview (directory access restricted).'
                  : 'Family caregiver team overview.'}
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 bg-[#FAF8F3] text-[#073B2C] border border-[#DDE5D1] rounded-lg">
              {members.length} {members.length === 1 ? 'member' : 'members'}
            </span>
          </div>

          {/* Members List */}
          {members.length > 0 ? (
            <div className="divide-y divide-[#DDE5D1]/60">
              {members.map((member) => {
                const memberRoleBadge = getRoleBadge(member.role);
                const displayName =
                  member.displayName ||
                  ('user' in member && (member as any).user?.displayName) ||
                  'Member';
                const email = 'user' in member ? (member as any).user?.email : undefined;

                return (
                  <div
                    key={member.id}
                    className="py-3 flex items-center justify-between gap-4 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-[#EEF3E7] border border-[#DDE5D1] text-[#073B2C] flex items-center justify-center font-bold text-xs shrink-0">
                        {displayName[0]?.toUpperCase() || 'M'}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#202521] truncate">
                          {displayName}
                        </p>
                        {email ? (
                          <p className="text-[11px] text-[#57635A] truncate">{email}</p>
                        ) : (
                          <p className="text-[11px] text-[#8A968D]">
                            Joined {formatCircleDate(member.joinedAt)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${memberRoleBadge.className}`}
                      >
                        {memberRoleBadge.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : role === 'HELPER' ? (
            <div className="py-8 text-center bg-[#FAF8F3] rounded-2xl p-6 border border-[#DDE5D1]">
              <span className="text-2xl block mb-2">🔒</span>
              <p className="text-xs font-semibold text-[#073B2C]">
                Directory Browsing Restricted
              </p>
              <p className="text-[11px] text-[#57635A] mt-1 max-w-sm mx-auto">
                In accordance with Kinova caregiver privacy guidelines, member directories are only
                accessible to Family Members and Owners.
              </p>
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-[#8A968D]">
              No members listed.
            </div>
          )}

          {/* Pending Invitations Preview (for Owners only) */}
          {capabilities?.canManageMembers && pendingInvitations.length > 0 && (
            <div className="mt-6 pt-4 border-t border-[#DDE5D1]/60">
              <h4 className="text-xs font-bold text-[#073B2C] uppercase tracking-wider mb-2">
                Pending Invitations ({pendingInvitations.length})
              </h4>
              <div className="space-y-2">
                {pendingInvitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between text-xs p-2.5 bg-[#FAF8F3] border border-[#DDE5D1]/60 rounded-xl"
                  >
                    <div className="truncate mr-2">
                      <span className="font-medium text-[#202521]">{inv.email}</span>
                      <span className="text-[#8A968D] text-[11px] ml-2">
                        Expires {formatCircleDate(inv.expiresAt)}
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-200 rounded shrink-0">
                      Invited as {inv.role}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Circle Details & Permissions Guide (1 column) */}
        <div className="bg-white rounded-3xl shadow-xs border border-[#DDE5D1] p-6 flex flex-col justify-between">
          <div>
            <h3 className="font-serif text-lg font-normal text-[#073B2C] mb-1">Your Circle Role</h3>
            <div className="flex items-center gap-2 mb-3">
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${roleBadge.className}`}
              >
                {roleBadge.label}
              </span>
              <span className="text-xs text-[#57635A]">
                {role === 'OWNER' ? 'Admin Access' : 'Care Access'}
              </span>
            </div>

            <p className="text-xs text-[#57635A] leading-relaxed mb-6">
              {getRoleDescription(role)}
            </p>

            <h4 className="text-xs font-bold text-[#073B2C] uppercase tracking-wider mb-3">
              Capabilities
            </h4>
            <ul className="text-xs text-[#57635A] space-y-2">
              <li className="flex items-center gap-2">
                <span className={capabilities?.canViewBasicMemberRoster || capabilities?.canViewFullMemberDirectory ? 'text-[#073B2C] font-bold' : 'text-[#8A968D]'}>
                  {capabilities?.canViewBasicMemberRoster || capabilities?.canViewFullMemberDirectory ? '✓' : '✗'}
                </span>
                <span>View member roster</span>
              </li>
              <li className="flex items-center gap-2">
                <span className={capabilities?.canManageMembers ? 'text-[#073B2C] font-bold' : 'text-[#8A968D]'}>
                  {capabilities?.canManageMembers ? '✓' : '✗'}
                </span>
                <span>Manage & invite members</span>
              </li>
              <li className="flex items-center gap-2">
                <span className={capabilities?.canEditCircle ? 'text-[#073B2C] font-bold' : 'text-[#8A968D]'}>
                  {capabilities?.canEditCircle ? '✓' : '✗'}
                </span>
                <span>Edit circle details</span>
              </li>
              <li className="flex items-center gap-2">
                <span className={capabilities?.canInitiateTransfer ? 'text-[#073B2C] font-bold' : 'text-[#8A968D]'}>
                  {capabilities?.canInitiateTransfer ? '✓' : '✗'}
                </span>
                <span>Initiate ownership transfer</span>
              </li>
            </ul>
          </div>

          <div className="pt-6 mt-6 border-t border-[#DDE5D1]/60 text-[11px] text-[#8A968D]">
            Care Circle ID: <code className="text-[#202521] font-mono">{circle.id}</code>
          </div>
        </div>
      </div>

      {/* Edit Circle Modal */}
      <EditCircleModal
        isOpen={editModalOpen}
        onClose={() => setEditModalOpen(false)}
      />

      {/* Initiate Ownership Transfer Modal */}
      <InitiateTransferModal
        isOpen={transferModalOpen}
        circleId={circle.id}
        circleName={circle.name}
        members={members}
        onClose={() => setTransferModalOpen(false)}
        onSuccess={handleRefresh}
      />
    </div>
  );
}
