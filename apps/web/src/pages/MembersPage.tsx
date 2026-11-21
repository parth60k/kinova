import { useState, useEffect, useCallback } from 'react';
import type { CircleRole, CircleMemberSummary, InvitableRole } from '@kinova/shared';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api, ApiError } from '../lib/api';
import AppLayout from '../components/AppLayout';
import Header from '../components/Header';
import { getRoleBadge } from '../components/CircleSwitcher';
import { formatCircleDate } from '../components/CircleOverview';
import ChangeRoleModal from '../components/ChangeRoleModal';
import RemoveMemberModal from '../components/RemoveMemberModal';
import TransferBanner from '../components/TransferBanner';
import InitiateTransferModal from '../components/InitiateTransferModal';

export default function MembersPage() {
  const { user } = useAuth();
  const {
    currentCircle,
    currentCircleId,
    currentCircleDetails,
    loading: circleContextLoading,
    refreshCircleDetails,
  } = useCircle();

  const [members, setMembers] = useState<CircleMemberSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isForbidden, setIsForbidden] = useState(false);

  // Modal states
  const [roleModalMember, setRoleModalMember] = useState<{
    id: string;
    displayName: string;
    role: CircleRole;
    email?: string;
  } | null>(null);

  const [removeModalMember, setRemoveModalMember] = useState<{
    id: string;
    displayName: string;
    role: CircleRole;
    email?: string;
  } | null>(null);

  const [transferModalOpen, setTransferModalOpen] = useState(false);

  const capabilities = currentCircleDetails?.capabilities;
  const isClosed = currentCircle?.status === 'CLOSED';
  const myRole = currentCircleDetails?.myRole || currentCircle?.myRole;
  const pendingTransfer = currentCircleDetails?.pendingTransfer;

  const loadMembers = useCallback(async () => {
    if (!currentCircleId) {
      setMembers([]);
      setLoading(false);
      return;
    }

    setError(null);
    setIsForbidden(false);

    try {
      const res = await api.members.list(currentCircleId);
      setMembers(res.data || []);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 403) {
        setIsForbidden(true);
      } else {
        setError(err?.message || 'Failed to load circle members');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentCircleId]);

  useEffect(() => {
    setLoading(true);
    loadMembers();
  }, [loadMembers]);

  async function handleRefresh() {
    setRefreshing(true);
    await loadMembers();
    await refreshCircleDetails();
  }

  async function handleUpdateRole(memberId: string, newRole: InvitableRole) {
    if (!currentCircleId) return;
    await api.members.updateRole(currentCircleId, memberId, { role: newRole });
    await loadMembers();
    await refreshCircleDetails();
  }

  async function handleRemoveMember(memberId: string) {
    if (!currentCircleId) return;
    await api.members.remove(currentCircleId, memberId);
    await loadMembers();
    await refreshCircleDetails();
  }

  return (
    <AppLayout
      activeNav="Members"
      actionButton={
        capabilities?.canInitiateTransfer && !isClosed && !pendingTransfer ? (
          <button
            type="button"
            onClick={() => setTransferModalOpen(true)}
            className="px-3.5 py-1.5 text-xs font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-xl transition flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <span>👑</span>
            <span>Transfer Ownership</span>
          </button>
        ) : undefined
      }
    >
      <div>
        {/* Header Title & Refresh */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-serif text-2xl sm:text-3xl font-normal text-[#073B2C]">Care Circle Members</h1>
              {members.length > 0 && (
                <span className="text-xs font-semibold px-2.5 py-0.5 bg-[#EEF3E7] text-[#073B2C] border border-[#DDE5D1] rounded-full">
                  {members.length}
                </span>
              )}
            </div>
            {currentCircle ? (
              <p className="text-xs text-[#57635A] mt-1">
                Managing caregivers and family for{' '}
                <span className="font-semibold text-[#202521]">{currentCircle.name}</span>{' '}
                (Care recipient: {currentCircle.recipientName})
              </p>
            ) : (
              <p className="text-xs text-[#57635A] mt-1">No circle selected</p>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing || !currentCircleId}
              className="px-3.5 py-2 text-xs font-semibold text-[#57635A] hover:text-[#073B2C] bg-white border border-[#DDE5D1] rounded-xl transition flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
            >
              <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
              <span>{refreshing ? 'Refreshing...' : 'Refresh Roster'}</span>
            </button>
          </div>
        </div>

        {/* Transfer Banner */}
        {currentCircleId && currentCircle && (
          <TransferBanner
            pendingTransfer={pendingTransfer}
            currentUserId={currentCircleDetails?.myUserId || user?.id || null}
            circleId={currentCircleId}
            circleName={currentCircle.name}
            canInitiateTransfer={capabilities?.canInitiateTransfer}
            canAcceptTransfer={capabilities?.canAcceptTransfer}
            isClosed={isClosed}
            onSuccess={loadMembers}
          />
        )}

        {/* Closed Circle Notice */}
        {isClosed && (
          <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-xs text-amber-900">
            <span className="text-lg">📁</span>
            <div>
              <span className="font-bold">Archived Circle:</span> This care circle is closed. Member roles
              cannot be modified and members cannot be removed.
            </div>
          </div>
        )}

        {/* Error Notice */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between gap-4 text-xs text-red-800">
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

        {/* Content based on state */}
        {!currentCircleId && !circleContextLoading ? (
          <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 text-center max-w-md mx-auto my-12">
            <span className="text-3xl block mb-2">⭕</span>
            <h3 className="text-base font-bold text-slate-800">No Circle Selected</h3>
            <p className="text-xs text-slate-500 mt-1">
              Select an existing care circle from the header to view and manage its member roster.
            </p>
          </div>
        ) : isForbidden ? (
          /* Privacy notice for Helper roles */
          <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto my-8">
            <div className="w-14 h-14 rounded-2xl bg-teal-50 border border-teal-100 text-teal-600 flex items-center justify-center text-2xl mx-auto mb-3 shadow-xs">
              🔒
            </div>
            <h3 className="text-lg font-bold text-slate-800">
              Care Team Directory Restricted
            </h3>
            <p className="text-xs text-slate-500 mt-2 leading-relaxed">
              In accordance with Kinova family privacy protections, complete member rosters and administrative
              controls are reserved for Family Members and Circle Owners. As a Care Helper, your assigned
              care duties are available on the Overview dashboard.
            </p>
          </div>
        ) : loading ? (
          /* Loading Skeletons */
          <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-6 space-y-4 animate-pulse">
            <div className="h-6 bg-slate-200 rounded w-1/4 mb-4" />
            <div className="h-12 bg-slate-100 rounded-xl" />
            <div className="h-12 bg-slate-100 rounded-xl" />
            <div className="h-12 bg-slate-100 rounded-xl" />
          </div>
        ) : members.length === 0 ? (
          <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 text-center">
            <p className="text-sm font-semibold text-slate-700">No active members found</p>
            <p className="text-xs text-slate-400 mt-1">
              Try refreshing or ensure the care circle is active.
            </p>
          </div>
        ) : (
          /* Members Table / List */
          <div className="bg-white rounded-3xl shadow-xs border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-800">Care Team Roster</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  {myRole === 'OWNER'
                    ? 'Owner controls: Update member roles or manage circle access.'
                    : 'Viewing active care circle participants.'}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {members.map((member) => {
                const roleBadge = getRoleBadge(member.role);
                const displayName =
                  member.displayName ||
                  ('user' in member && (member as any).user?.displayName) ||
                  'Member';
                const email = 'user' in member ? (member as any).user?.email : undefined;
                const isCurrentUser = Boolean(
                  ('userId' in member && member.userId && currentCircleDetails?.myUserId && member.userId === currentCircleDetails.myUserId) ||
                  ('user' in member && (member as any).user?.email && user?.email && (member as any).user.email.toLowerCase() === user.email.toLowerCase())
                );
                const isMemberOwner = member.role === 'OWNER';

                return (
                  <div
                    key={member.id}
                    className="p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition hover:bg-slate-50/50"
                  >
                    {/* Member Info */}
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-teal-50 border border-teal-100 text-teal-800 flex items-center justify-center font-bold text-sm shrink-0">
                        {displayName[0]?.toUpperCase() || 'M'}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-slate-800 truncate">
                            {displayName}
                          </span>
                          {isCurrentUser && (
                            <span className="text-[10px] font-bold px-1.5 py-0.2 bg-teal-50 text-teal-700 border border-teal-200 rounded">
                              You
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${roleBadge.className}`}
                          >
                            {roleBadge.label}
                          </span>
                        </div>

                        {email ? (
                          <p className="text-xs text-slate-500 truncate mt-0.5">{email}</p>
                        ) : (
                          <p className="text-xs text-slate-400 mt-0.5">
                            Joined {formatCircleDate(member.joinedAt)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Member Action Buttons (Authorized Owners Only) */}
                    {capabilities?.canManageMembers && !isClosed && (
                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        {/* Change Role Button (disabled for Owner role) */}
                        {!isMemberOwner ? (
                          <button
                            type="button"
                            onClick={() =>
                              setRoleModalMember({
                                id: member.id,
                                displayName,
                                role: member.role,
                                email,
                              })
                            }
                            className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 rounded-xl transition cursor-pointer"
                          >
                            Change Role
                          </button>
                        ) : (
                          <span
                            className="text-[11px] text-slate-400 px-2 py-1"
                            title="Ownership transfer requires a dedicated transfer ceremony"
                          >
                            Circle Owner
                          </span>
                        )}

                        {/* Remove Member Button (disabled for Owner or Self) */}
                        {!isMemberOwner && !isCurrentUser ? (
                          <button
                            type="button"
                            onClick={() =>
                              setRemoveModalMember({
                                id: member.id,
                                displayName,
                                role: member.role,
                                email,
                              })
                            }
                            className="px-3 py-1.5 text-xs font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 border border-red-200 rounded-xl transition cursor-pointer"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Role Change Modal */}
      <ChangeRoleModal
        isOpen={!!roleModalMember}
        member={roleModalMember}
        circleName={currentCircle?.name || 'this circle'}
        onClose={() => setRoleModalMember(null)}
        onConfirm={handleUpdateRole}
      />

      {/* Remove Member Confirmation Modal */}
      <RemoveMemberModal
        isOpen={!!removeModalMember}
        member={removeModalMember}
        circleName={currentCircle?.name || 'this circle'}
        onClose={() => setRemoveModalMember(null)}
        onConfirm={handleRemoveMember}
      />

      {/* Initiate Ownership Transfer Modal */}
      {currentCircleId && (
        <InitiateTransferModal
          isOpen={transferModalOpen}
          circleId={currentCircleId}
          circleName={currentCircle?.name || 'this circle'}
          members={members}
          onClose={() => setTransferModalOpen(false)}
          onSuccess={handleRefresh}
        />
      )}
    </AppLayout>
  );
}
