import { supabase } from './supabase';
import type {
  ApiResponse,
  HealthResponse,
  MeResponse,
  Circle,
  CircleListItem,
  CircleDetailsResponse,
  CircleMemberSummary,
  CircleRole,
  CircleInvitation,
  IncomingInvitation,
  IncomingOwnershipTransfer,
  InvitationDetailsResponse,
  OwnershipTransferOffer,
  CreateCircleInput,
  InviteMemberInput,
  UpdateMemberRoleInput,
  AcceptInvitationInput,
  InitiateOwnershipTransferInput,
  AcceptOwnershipTransferInput,
  RejectOwnershipTransferInput,
  CancelOwnershipTransferInput,
  MedicationSchedule,
  CreateMedicationScheduleInput,
  UpdateMedicationScheduleInput,
  ConfirmDoseInput,
  DoseInstance,
  CareTask,
  CreateCareTaskInput,
  UpdateCareTaskInput,
  CompleteCareTaskInput,
} from '@kinova/shared';

export function getApiBaseUrl(): string {
  return import.meta.env?.VITE_API_URL || process.env.VITE_API_URL || 'http://localhost:3001';
}

/**
 * Structured API Error class capturing HTTP status, server error codes,
 * validation details, and rate-limiting retry windows.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly retryAfter?: number;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    retryAfter?: number;
  }) {
    super(options.message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
    this.retryAfter = options.retryAfter;

    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
}

/**
 * Typed API client for the Kinova Express backend.
 * Automatically attaches the Supabase access token as a Bearer header for authenticated requests.
 * Public endpoints can specify `skipAuth: true` to avoid attaching authorization headers.
 */
export async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return {};
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}

export async function request<T>(path: string, options?: RequestOptions): Promise<T> {
  const authHeaders = options?.skipAuth ? {} : await getAuthHeaders();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders,
    ...(options?.headers as Record<string, string> | undefined),
  };

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
  });

  let json: any = null;
  const contentType = res.headers.get('content-type');
  if (contentType && contentType.includes('application/json')) {
    try {
      json = await res.json();
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const status = res.status;
    const retryAfterHeader = res.headers.get('Retry-After');
    const parsedRetryAfter = retryAfterHeader ? parseInt(retryAfterHeader, 10) : undefined;
    const retryAfter = Number.isNaN(parsedRetryAfter) ? undefined : parsedRetryAfter;

    const code =
      json?.error?.code ||
      (status === 400
        ? 'BAD_REQUEST'
        : status === 401
        ? 'UNAUTHORIZED'
        : status === 403
        ? 'FORBIDDEN'
        : status === 404
        ? 'NOT_FOUND'
        : status === 429
        ? 'TOO_MANY_REQUESTS'
        : 'API_ERROR');

    const message = json?.error?.message || res.statusText || 'An unexpected API error occurred';
    const details = json?.error?.details;

    throw new ApiError({
      status,
      code,
      message,
      details,
      retryAfter,
    });
  }

  return json as T;
}

export const api = {
  // Phase 1 Foundations
  health: () => request<HealthResponse>('/health'),
  me: () =>
    request<{ success: boolean; data: { id: string; email: string; appUser: unknown } }>('/api/me'),

  // Phase 2: Circles
  circles: {
    list: () => request<ApiResponse<CircleListItem[]>>('/api/circles'),

    create: (input: CreateCircleInput) =>
      request<ApiResponse<{ circle: Circle; myRole: CircleRole }>>('/api/circles', {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    getDetails: (circleId: string) =>
      request<ApiResponse<CircleDetailsResponse>>(`/api/circles/${encodeURIComponent(circleId)}`),

    update: (circleId: string, input: { name?: string; recipientName?: string }) =>
      request<ApiResponse<Circle>>(`/api/circles/${encodeURIComponent(circleId)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
  },

  // Phase 2: Members
  members: {
    list: (circleId: string) =>
      request<ApiResponse<CircleMemberSummary[]>>(
        `/api/circles/${encodeURIComponent(circleId)}/members`
      ),

    updateRole: (circleId: string, memberId: string, input: UpdateMemberRoleInput) =>
      request<ApiResponse<{ id: string; role: CircleRole; updatedAt: string }>>(
        `/api/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(memberId)}/role`,
        {
          method: 'PATCH',
          body: JSON.stringify(input),
        }
      ),

    remove: (circleId: string, memberId: string) =>
      request<ApiResponse<{ id: string; status: 'REMOVED'; updatedAt: string }>>(
        `/api/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(memberId)}`,
        {
          method: 'DELETE',
        }
      ),
  },

  // Phase 2: Invitations
  invitations: {
    create: (circleId: string, input: InviteMemberInput) =>
      request<ApiResponse<{ invitation: CircleInvitation; token: string }>>(
        `/api/circles/${encodeURIComponent(circleId)}/invitations`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),

    list: (circleId: string) =>
      request<ApiResponse<CircleInvitation[]>>(
        `/api/circles/${encodeURIComponent(circleId)}/invitations`
      ),

    revoke: (circleId: string, invitationId: string) =>
      request<ApiResponse<{ id: string; status: 'REVOKED'; updatedAt: string }>>(
        `/api/circles/${encodeURIComponent(circleId)}/invitations/${encodeURIComponent(invitationId)}`,
        {
          method: 'DELETE',
        }
      ),

    preview: (token: string) =>
      request<ApiResponse<InvitationDetailsResponse>>(
        `/api/invitations/${encodeURIComponent(token)}`,
        {
          skipAuth: true,
        }
      ),

    listIncoming: () =>
      request<ApiResponse<IncomingInvitation[]>>('/api/invitations/incoming'),

    acceptById: (invitationId: string) =>
      request<ApiResponse<{ circleId: string; role: CircleRole }>>(
        `/api/invitations/${encodeURIComponent(invitationId)}/accept`,
        { method: 'POST' }
      ),

    rejectById: (invitationId: string) =>
      request<ApiResponse<{ success: boolean; message: string }>>(
        `/api/invitations/${encodeURIComponent(invitationId)}/reject`,
        { method: 'POST' }
      ),

    accept: (input: AcceptInvitationInput) =>
      request<ApiResponse<{ circleId: string; role: CircleRole }>>('/api/invitations/accept', {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    reject: (token: string) =>
      request<ApiResponse<{ message: string }>>('/api/invitations/reject', {
        method: 'POST',
        body: JSON.stringify({ token }),
        skipAuth: true,
      }),
  },

  // Phase 2: Ownership Transfers
  transfers: {
    listIncoming: () =>
      request<ApiResponse<IncomingOwnershipTransfer[]>>('/api/transfers/incoming'),

    initiate: (circleId: string, input: InitiateOwnershipTransferInput) =>
      request<ApiResponse<OwnershipTransferOffer>>(
        `/api/circles/${encodeURIComponent(circleId)}/ownership-transfer`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),

    accept: (
      circleId: string,
      input: AcceptOwnershipTransferInput,
      reauthToken: string
    ) =>
      request<ApiResponse<{ success: boolean; newRole: CircleRole }>>(
        `/api/circles/${encodeURIComponent(circleId)}/ownership-transfer/accept`,
        {
          method: 'POST',
          headers: {
            'x-reauth-token': reauthToken,
          },
          body: JSON.stringify(input),
        }
      ),

    reject: (circleId: string, input: RejectOwnershipTransferInput) =>
      request<ApiResponse<{ success: boolean; status: string }>>(
        `/api/circles/${encodeURIComponent(circleId)}/ownership-transfer/reject`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),

    cancel: (circleId: string, input: CancelOwnershipTransferInput) =>
      request<ApiResponse<{ success: boolean; status: string }>>(
        `/api/circles/${encodeURIComponent(circleId)}/ownership-transfer/cancel`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),
  },

  // Phase 2: Sensitive Action Re-Authentication
  auth: {
    reauthenticate: (password: string, purpose: string = 'ownership_transfer') =>
      request<ApiResponse<{ reauthToken: string; expiresInSeconds: number }>>(
        '/api/auth/reauthenticate',
        {
          method: 'POST',
          body: JSON.stringify({ password, purpose }),
        }
      ),
  },

  // Phase 3: Medication Management & Dose Tracking
  medications: {
    list: (circleId: string) =>
      request<ApiResponse<MedicationSchedule[]>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications`
      ),

    get: (circleId: string, scheduleId: string) =>
      request<ApiResponse<MedicationSchedule>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications/${encodeURIComponent(scheduleId)}`
      ),

    create: (circleId: string, input: CreateMedicationScheduleInput) =>
      request<ApiResponse<MedicationSchedule>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),

    update: (circleId: string, scheduleId: string, input: UpdateMedicationScheduleInput) =>
      request<ApiResponse<MedicationSchedule>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications/${encodeURIComponent(scheduleId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(input),
        }
      ),

    archive: (circleId: string, scheduleId: string) =>
      request<ApiResponse<MedicationSchedule>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications/${encodeURIComponent(scheduleId)}/archive`,
        {
          method: 'POST',
        }
      ),

    listDoses: (
      circleId: string,
      filters?: {
        scheduleId?: string;
        startDate?: string;
        endDate?: string;
        status?: string;
      }
    ) => {
      const params = new URLSearchParams();
      if (filters?.scheduleId) params.append('scheduleId', filters.scheduleId);
      if (filters?.startDate) params.append('startDate', filters.startDate);
      if (filters?.endDate) params.append('endDate', filters.endDate);
      if (filters?.status) params.append('status', filters.status);
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<ApiResponse<DoseInstance[]>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications/doses${query}`
      );
    },

    confirmDose: (circleId: string, doseId: string, input: ConfirmDoseInput) =>
      request<ApiResponse<DoseInstance>>(
        `/api/circles/${encodeURIComponent(circleId)}/medications/doses/${encodeURIComponent(doseId)}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),
  },

  // Phase 3: Care Tasks
  tasks: {
    list: (
      circleId: string,
      filters?: {
        status?: string;
        priority?: string;
        assignedMemberId?: string;
      }
    ) => {
      const params = new URLSearchParams();
      if (filters?.status) params.append('status', filters.status);
      if (filters?.priority) params.append('priority', filters.priority);
      if (filters?.assignedMemberId) params.append('assignedMemberId', filters.assignedMemberId);
      const query = params.toString() ? `?${params.toString()}` : '';
      return request<ApiResponse<CareTask[]>>(
        `/api/circles/${encodeURIComponent(circleId)}/tasks${query}`
      );
    },

    get: (circleId: string, taskId: string) =>
      request<ApiResponse<CareTask>>(
        `/api/circles/${encodeURIComponent(circleId)}/tasks/${encodeURIComponent(taskId)}`
      ),

    create: (circleId: string, input: CreateCareTaskInput) =>
      request<ApiResponse<CareTask>>(
        `/api/circles/${encodeURIComponent(circleId)}/tasks`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        }
      ),

    update: (circleId: string, taskId: string, input: UpdateCareTaskInput) =>
      request<ApiResponse<CareTask>>(
        `/api/circles/${encodeURIComponent(circleId)}/tasks/${encodeURIComponent(taskId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(input),
        }
      ),

    complete: (circleId: string, taskId: string, input?: CompleteCareTaskInput) =>
      request<ApiResponse<CareTask>>(
        `/api/circles/${encodeURIComponent(circleId)}/tasks/${encodeURIComponent(taskId)}/complete`,
        {
          method: 'POST',
          body: JSON.stringify(input || {}),
        }
      ),

    archive: (circleId: string, taskId: string) =>
      request<ApiResponse<CareTask>>(
        `/api/circles/${encodeURIComponent(circleId)}/tasks/${encodeURIComponent(taskId)}/archive`,
        {
          method: 'POST',
        }
      ),
  },
};
