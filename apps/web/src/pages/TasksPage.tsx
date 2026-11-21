import React, { useState, useEffect, useCallback } from 'react';
import type {
  CareTask,
  TaskPriority,
  TaskStatus,
  CircleMemberSummary,
} from '@kinova/shared';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api, ApiError } from '../lib/api';
import AppLayout from '../components/AppLayout';
import Header from '../components/Header';
import { formatCircleDate } from '../components/CircleOverview';
import TransferBanner from '../components/TransferBanner';

export function getTaskPriorityBadge(priority: TaskPriority): { label: string; className: string } {
  switch (priority) {
    case 'URGENT':
      return { label: 'Urgent', className: 'bg-red-50 text-red-700 border-red-200' };
    case 'HIGH':
      return { label: 'High', className: 'bg-orange-50 text-orange-700 border-orange-200' };
    case 'MEDIUM':
      return { label: 'Medium', className: 'bg-blue-50 text-blue-700 border-blue-200' };
    case 'LOW':
      return { label: 'Low', className: 'bg-slate-50 text-slate-600 border-slate-200' };
    default:
      return { label: priority, className: 'bg-slate-50 text-slate-600 border-slate-200' };
  }
}

export function getTaskStatusBadge(status: TaskStatus): { label: string; className: string } {
  switch (status) {
    case 'PENDING':
      return { label: 'Pending', className: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'COMPLETED':
      return { label: 'Completed', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'CANCELLED':
      return { label: 'Cancelled', className: 'bg-slate-50 text-slate-400 border-slate-200 line-through' };
    case 'ARCHIVED':
      return { label: 'Archived', className: 'bg-slate-100 text-slate-600 border-slate-200' };
    default:
      return { label: status, className: 'bg-slate-50 text-slate-600 border-slate-200' };
  }
}

export default function TasksPage() {
  const { user } = useAuth();
  const {
    currentCircle,
    currentCircleId,
    currentCircleDetails,
    refreshCircleDetails,
  } = useCircle();

  const [tasks, setTasks] = useState<CareTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');

  // Modal states
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<CareTask | null>(null);
  const [completeModalTask, setCompleteModalTask] = useState<CareTask | null>(null);
  const [archiveConfirmTask, setArchiveConfirmTask] = useState<CareTask | null>(null);

  const capabilities = currentCircleDetails?.capabilities;
  const isClosed = currentCircle?.status === 'CLOSED';
  const members = currentCircleDetails?.members || [];
  const pendingTransfer = currentCircleDetails?.pendingTransfer;

  const canManage = Boolean(capabilities?.canManageTasks) && !isClosed;
  const canComplete = Boolean(capabilities?.canCompleteTask) && !isClosed;

  const loadTasks = useCallback(async () => {
    if (!currentCircleId) {
      setTasks([]);
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const filters: { status?: string; priority?: string } = {};
      if (statusFilter !== 'ALL') filters.status = statusFilter;
      if (priorityFilter !== 'ALL') filters.priority = priorityFilter;

      const res = await api.tasks.list(currentCircleId, filters);
      setTasks(res.data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load care tasks');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentCircleId, statusFilter, priorityFilter]);

  useEffect(() => {
    setLoading(true);
    loadTasks();
  }, [loadTasks]);

  async function handleRefresh() {
    setRefreshing(true);
    await Promise.all([loadTasks(), refreshCircleDetails()]);
  }

  async function handleArchiveTask(taskId: string) {
    if (!currentCircleId) return;
    try {
      await api.tasks.archive(currentCircleId, taskId);
      setArchiveConfirmTask(null);
      await loadTasks();
    } catch (err: any) {
      alert(err?.message || 'Failed to archive care task');
    }
  }

  return (
    <AppLayout
      activeNav="Tasks"
      actionButton={
        canManage ? (
          <button
            type="button"
            onClick={() => {
              setEditingTask(null);
              setTaskModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-[#073B2C] bg-[#DDF45B] hover:bg-[#CEE64C] rounded-xl transition cursor-pointer shadow-xs"
          >
            <span className="text-sm font-extrabold leading-none">+</span>
            <span>New Task</span>
          </button>
        ) : undefined
      }
    >
      <div>
        {/* Pending Transfer Alert Banner */}
        {pendingTransfer && currentCircle && (
          <div className="mb-6">
            <TransferBanner
              pendingTransfer={pendingTransfer}
              currentUserId={currentCircleDetails?.myUserId || user?.id || null}
              circleId={currentCircle.id}
              circleName={currentCircle.name}
              canInitiateTransfer={capabilities?.canInitiateTransfer}
              canAcceptTransfer={capabilities?.canAcceptTransfer}
              isClosed={isClosed}
              onSuccess={loadTasks}
            />
          </div>
        )}

        {/* Page Header */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="font-serif text-2xl sm:text-3xl font-normal text-[#073B2C]">Care Tasks</h1>
              <span className="text-xs font-semibold px-2.5 py-0.5 bg-[#EEF3E7] text-[#073B2C] border border-[#DDE5D1] rounded-full">
                {tasks.length}
              </span>
            </div>
            <p className="text-xs text-[#57635A] mt-1">
              Care coordination tasks, appointments, chores, and caregiver assignments.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing || loading}
              className="p-2 text-[#57635A] hover:text-[#073B2C] bg-white border border-[#DDE5D1] rounded-xl hover:bg-[#FAF8F3] transition cursor-pointer disabled:opacity-50 shadow-xs"
              title="Refresh tasks"
            >
              <svg
                className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>

            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setEditingTask(null);
                  setTaskModalOpen(true);
                }}
                className="px-4 py-2 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-bold text-xs rounded-xl shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>+</span>
                <span>New Task</span>
              </button>
            )}
          </div>
        </div>

        {/* Closed Circle Notice */}
        {isClosed && (
          <div className="mb-6 p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-amber-800 text-xs">
            <span className="text-lg">🔒</span>
            <div>
              <p className="font-semibold">This care circle is closed</p>
              <p className="text-amber-700 mt-0.5">
                Care tasks are preserved in read-only mode.
              </p>
            </div>
          </div>
        )}

        {/* Filter Controls */}
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-[#DDE5D1] text-xs shadow-xs">
            <span className="px-2 text-[#8A968D] font-bold text-[10px] uppercase">Status:</span>
            {['ALL', 'PENDING', 'COMPLETED', 'ARCHIVED'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  statusFilter === st
                    ? 'bg-[#073B2C] text-[#FAF8F3] shadow-xs font-semibold'
                    : 'text-[#57635A] hover:text-[#073B2C] hover:bg-[#FAF8F3]'
                }`}
              >
                {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-[#DDE5D1] text-xs shadow-xs">
            <span className="px-2 text-[#8A968D] font-bold text-[10px] uppercase">Priority:</span>
            {['ALL', 'URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((pr) => (
              <button
                key={pr}
                type="button"
                onClick={() => setPriorityFilter(pr)}
                className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                  priorityFilter === pr
                    ? 'bg-[#073B2C] text-[#FAF8F3] shadow-xs font-semibold'
                    : 'text-[#57635A] hover:text-[#073B2C] hover:bg-[#FAF8F3]'
                }`}
              >
                {pr === 'ALL' ? 'All' : pr.charAt(0) + pr.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between text-red-800 text-xs">
            <div className="flex items-center gap-2">
              <span>⚠️</span>
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              className="text-xs font-semibold underline hover:no-underline ml-4"
            >
              Retry
            </button>
          </div>
        )}

        {/* Tasks List */}
        {loading ? (
          <div className="py-16 text-center text-slate-400">
            <svg className="animate-spin h-6 w-6 mx-auto mb-3 text-teal-600" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <p className="text-xs">Loading care tasks...</p>
          </div>
        ) : tasks.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center border border-slate-200 shadow-xs">
            <span className="text-4xl block mb-3">📋</span>
            <h3 className="text-base font-bold text-slate-800 mb-1">No care tasks found</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mb-6">
              Create tasks for doctor visits, grocery errands, therapy appointments, and home care duties.
            </p>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setEditingTask(null);
                  setTaskModalOpen(true);
                }}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-semibold text-xs rounded-xl shadow-xs transition cursor-pointer"
              >
                + Create First Task
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {tasks.map((task) => {
              const priorityBadge = getTaskPriorityBadge(task.priority);
              const statusBadge = getTaskStatusBadge(task.status);
              const isCompleted = task.status === 'COMPLETED';
              const isArchived = task.status === 'ARCHIVED';

              return (
                <div
                  key={task.id}
                  className={`bg-white rounded-3xl p-5 border shadow-xs transition flex flex-col justify-between ${
                    isCompleted
                      ? 'border-emerald-100 bg-emerald-50/20'
                      : isArchived
                      ? 'border-slate-200 bg-slate-50/60 opacity-80'
                      : 'border-slate-200 hover:border-teal-200'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="min-w-0 pr-2">
                        <h3 className={`text-base font-bold text-slate-800 break-words ${isCompleted ? 'line-through text-slate-500' : ''}`}>
                          {task.title}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${priorityBadge.className}`}>
                          {priorityBadge.label}
                        </span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${statusBadge.className}`}>
                          {statusBadge.label}
                        </span>
                      </div>
                    </div>

                    {task.description && (
                      <p className="text-xs text-slate-600 mb-3 leading-relaxed">
                        {task.description}
                      </p>
                    )}

                    {/* Due Date & Time */}
                    <div className="flex items-center gap-3 text-xs text-slate-500 mt-2">
                      <span className="flex items-center gap-1">
                        📅 <strong>{task.dueDate}</strong>
                      </span>
                      {task.dueTime && (
                        <span className="flex items-center gap-1">
                          🕒 {task.dueTime}
                        </span>
                      )}
                    </div>

                    {/* Completion details */}
                    {isCompleted && (
                      <div className="mt-3 text-xs bg-emerald-50 border border-emerald-100 p-2.5 rounded-xl text-emerald-900">
                        <p className="font-semibold text-[11px] uppercase tracking-wider mb-0.5">
                          ✓ Completed {task.completedAt ? `on ${formatCircleDate(task.completedAt)}` : ''}
                        </p>
                        {task.completionNotes && (
                          <p className="text-emerald-800 italic mt-0.5 text-xs">
                            "{task.completionNotes}"
                          </p>
                        )}
                      </div>
                    )}

                    {/* Assignee Footer */}
                    <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                      <div>
                        {task.assignedMemberName ? (
                          <span>👤 Assigned to: <strong className="text-slate-700">{task.assignedMemberName}</strong></span>
                        ) : (
                          <span className="text-slate-400">👤 Unassigned</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions Bar */}
                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                    <div>
                      {!isCompleted && !isArchived && canComplete && (
                        <button
                          type="button"
                          onClick={() => setCompleteModalTask(task)}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs rounded-xl shadow-xs transition flex items-center gap-1 cursor-pointer"
                        >
                          <span>✓</span>
                          <span>Complete Task</span>
                        </button>
                      )}
                    </div>

                    {canManage && (
                      <div className="flex items-center gap-2">
                        {!isArchived && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTask(task);
                              setTaskModalOpen(true);
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition cursor-pointer"
                          >
                            Edit
                          </button>
                        )}
                        {!isArchived ? (
                          <button
                            type="button"
                            onClick={() => setArchiveConfirmTask(task)}
                            className="px-3 py-1.5 text-xs font-semibold text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition cursor-pointer"
                          >
                            Archive
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Archived</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Task Modal */}
      {taskModalOpen && (
        <AddEditTaskModal
          isOpen={taskModalOpen}
          editingTask={editingTask}
          members={members}
          onClose={() => setTaskModalOpen(false)}
          onSuccess={async () => {
            setTaskModalOpen(false);
            await loadTasks();
          }}
          circleId={currentCircleId!}
        />
      )}

      {/* Complete Task Modal */}
      {completeModalTask && (
        <CompleteTaskModal
          isOpen={Boolean(completeModalTask)}
          task={completeModalTask}
          onClose={() => setCompleteModalTask(null)}
          onSuccess={async () => {
            setCompleteModalTask(null);
            await loadTasks();
          }}
          circleId={currentCircleId!}
        />
      )}

      {/* Archive Task Confirmation Alert */}
      {archiveConfirmTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202521]/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-[#DDE5D1] shadow-xl">
            <h3 className="font-serif text-lg font-normal text-[#073B2C] mb-2">Archive Task?</h3>
            <p className="text-xs text-[#57635A] leading-relaxed mb-4">
              Are you sure you want to archive <strong>{archiveConfirmTask.title}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveConfirmTask(null)}
                className="px-3.5 py-2 text-xs font-semibold text-[#57635A] hover:bg-[#FAF8F3] rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleArchiveTask(archiveConfirmTask.id)}
                className="px-3.5 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-xs transition cursor-pointer"
              >
                Yes, Archive
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}

// ---------------------------------------------------------------------------
// Add / Edit Task Modal Component
// ---------------------------------------------------------------------------
export interface AddEditTaskModalProps {
  isOpen: boolean;
  editingTask: CareTask | null;
  members: CircleMemberSummary[];
  circleId: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export function AddEditTaskModal({
  isOpen,
  editingTask,
  members,
  circleId,
  onClose,
  onSuccess,
}: AddEditTaskModalProps) {
  const [title, setTitle] = useState(editingTask?.title || '');
  const [description, setDescription] = useState(editingTask?.description || '');
  const [dueDate, setDueDate] = useState(editingTask?.dueDate || new Date().toISOString().split('T')[0]);
  const [dueTime, setDueTime] = useState(editingTask?.dueTime || '');
  const [priority, setPriority] = useState<TaskPriority>(editingTask?.priority || 'MEDIUM');
  const [assignedMemberId, setAssignedMemberId] = useState(editingTask?.assignedMemberId || '');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Synchronize and reset form state when modal opens or editing target changes
  useEffect(() => {
    if (isOpen) {
      setTitle(editingTask?.title || '');
      setDescription(editingTask?.description || '');
      setDueDate(editingTask?.dueDate || new Date().toISOString().split('T')[0]);
      setDueTime(editingTask?.dueTime || '');
      setPriority(editingTask?.priority || 'MEDIUM');
      setAssignedMemberId(editingTask?.assignedMemberId || '');
      setFormError(null);
      setSubmitting(false);
    }
  }, [isOpen, editingTask]);

  // Handle Escape key dismissal
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !submitting) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (!title.trim()) {
      setFormError('Task title is required.');
      return;
    }
    if (!dueDate) {
      setFormError('Due date is required.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingTask) {
        await api.tasks.update(circleId, editingTask.id, {
          title: title.trim(),
          description: description.trim() || null,
          dueDate,
          dueTime: dueTime.trim() || null,
          priority,
          assignedMemberId: assignedMemberId || null,
        });
      } else {
        await api.tasks.create(circleId, {
          title: title.trim(),
          description: description.trim() || null,
          dueDate,
          dueTime: dueTime.trim() || null,
          priority,
          assignedMemberId: assignedMemberId || null,
        });
      }
      await onSuccess();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save care task');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202521]/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-slate-200 shadow-xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-slate-800">
            {editingTask ? 'Edit Care Task' : 'New Care Task'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {formError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Task Title *
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Schedule cardiologist follow-up, Pick up groceries"
              className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Description (Optional)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide context, address, or special caregiver instructions..."
              className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Due Date *
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Due Time (Optional)
              </label>
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Priority *
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Assigned Member (Optional)
              </label>
              <select
                value={assignedMemberId}
                onChange={(e) => setAssignedMemberId(e.target.value)}
                className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
              >
                <option value="">Unassigned (Any Caregiver)</option>
                {members.map((m) => {
                  const uId = (m as any).userId || (m as any).user_id || (m as any).user?.id || m.id;
                  return (
                    <option key={m.id} value={uId}>
                      {m.displayName || 'Member'} ({m.role})
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : editingTask ? 'Save Changes' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Complete Task Modal Component
// ---------------------------------------------------------------------------
export interface CompleteTaskModalProps {
  isOpen: boolean;
  task: CareTask;
  circleId: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export function CompleteTaskModal({
  isOpen,
  task,
  circleId,
  onClose,
  onSuccess,
}: CompleteTaskModalProps) {
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setNotes('');
      setModalError(null);
      setSubmitting(false);
    }
  }, [isOpen]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !submitting) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSubmitting(true);

    try {
      await api.tasks.complete(circleId, task.id, {
        notes: notes.trim() || null,
      });
      await onSuccess();
    } catch (err: any) {
      setModalError(err?.message || 'Failed to complete task');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202521]/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-3xl p-6 max-w-md w-full border border-slate-200 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-bold text-slate-800">Complete Care Task</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <p className="text-xs text-slate-600 mb-4">
          Mark <strong>{task.title}</strong> as completed?
        </p>

        {modalError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
            {modalError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Completion Notes / Observations (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Appointment went well, follow-up scheduled for next month."
              className="w-full text-xs px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Completing...' : 'Mark Complete'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
