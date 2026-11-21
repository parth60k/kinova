import { useState } from 'react';
import type { IncomingInvitation, CircleRole } from '@kinova/shared';
import { api, ApiError } from '../lib/api';
import { useCircle } from '../contexts/CircleContext';
import { getRoleBadge } from './CircleSwitcher';
import { formatCircleDate } from './CircleOverview';

interface IncomingInvitationsListProps {
  invitations: IncomingInvitation[];
  loading?: boolean;
  onUpdated?: () => Promise<void> | void;
  compact?: boolean;
}

export default function IncomingInvitationsList({
  invitations,
  loading = false,
  onUpdated,
  compact = false,
}: IncomingInvitationsListProps) {
  const { refreshCircles, selectCircle } = useCircle();
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'accept' | 'reject' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  async function handleAccept(invitation: IncomingInvitation) {
    setActionId(invitation.id);
    setActionType('accept');
    setFeedback(null);

    try {
      const res = await api.invitations.acceptById(invitation.id);
      setFeedback({
        type: 'success',
        message: `You have successfully joined "${invitation.circleName}" as ${invitation.role.replace('_', ' ')}.`,
      });

      // Refresh circle context and automatically switch to newly joined circle
      await refreshCircles();
      if (res.data?.circleId) {
        await selectCircle(res.data.circleId);
      }

      if (onUpdated) {
        await onUpdated();
      }
    } catch (err: any) {
      const message =
        err instanceof ApiError
          ? err.message
          : err?.message || 'Failed to accept invitation. Please try again.';
      setFeedback({ type: 'error', message });
    } finally {
      setActionId(null);
      setActionType(null);
    }
  }

  async function handleReject(invitation: IncomingInvitation) {
    const confirmed = window.confirm(
      `Are you sure you want to decline the invitation to join "${invitation.circleName}"?`
    );
    if (!confirmed) return;

    setActionId(invitation.id);
    setActionType('reject');
    setFeedback(null);

    try {
      await api.invitations.rejectById(invitation.id);
      setFeedback({
        type: 'success',
        message: `You have declined the invitation to join "${invitation.circleName}".`,
      });

      if (onUpdated) {
        await onUpdated();
      }
    } catch (err: any) {
      const message =
        err instanceof ApiError
          ? err.message
          : err?.message || 'Failed to decline invitation. Please try again.';
      setFeedback({ type: 'error', message });
    } finally {
      setActionId(null);
      setActionType(null);
    }
  }

  if (loading && invitations.length === 0) {
    return (
      <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Loading invitations">
        <div className="h-20 bg-slate-100 rounded-2xl" />
        <div className="h-20 bg-slate-100 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-red-50 border border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-center gap-2">
            <span>{feedback.type === 'success' ? '✅' : '⚠️'}</span>
            <span className="font-medium">{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold px-2 py-0.5 rounded hover:bg-black/5 cursor-pointer"
            aria-label="Dismiss message"
          >
            ✕
          </button>
        </div>
      )}

      {invitations.length === 0 ? (
        <div className="bg-slate-50/80 border border-slate-200 rounded-2xl p-6 text-center">
          <span className="text-2xl block mb-2">📭</span>
          <p className="text-sm font-semibold text-slate-700">No Pending Invitations</p>
          <p className="text-xs text-slate-500 mt-1">
            You do not have any pending care circle invitations at this time.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {invitations.map((inv) => {
            const roleBadge = getRoleBadge(inv.role);
            const isActing = actionId === inv.id;
            const isAccepting = isActing && actionType === 'accept';
            const isRejecting = isActing && actionType === 'reject';

            return (
              <div
                key={inv.id}
                className={`bg-white border rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition shadow-xs ${
                  compact ? 'border-teal-200 hover:border-teal-300' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <h4 className="text-base font-bold text-slate-800 truncate">
                      {inv.circleName}
                    </h4>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${roleBadge.className}`}
                    >
                      Invited as {roleBadge.label}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600">
                    Care recipient: <span className="font-semibold text-slate-800">{inv.recipientName}</span>
                  </p>

                  <p className="text-[11px] text-slate-400 mt-1">
                    Invited by <span className="font-medium text-slate-600">{inv.inviterDisplayName || inv.inviterName || 'Circle Owner'}</span> •{' '}
                    Expires on {formatCircleDate(inv.expiresAt)}
                  </p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => handleReject(inv)}
                    disabled={isActing}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 border border-slate-200 rounded-xl transition cursor-pointer disabled:opacity-50"
                  >
                    {isRejecting ? 'Declining...' : 'Decline'}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleAccept(inv)}
                    disabled={isActing}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isAccepting ? (
                      <>
                        <span className="animate-spin inline-block">🔄</span>
                        <span>Joining...</span>
                      </>
                    ) : (
                      <>
                        <span>✓</span>
                        <span>Accept Invitation</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
