import type {
  BudgetRevision,
  GstRatePercent,
  PaymentRequest,
  Project,
  SafeUser,
  SandboxPersonaPreview,
  SiteDpr,
  StorageMode,
  TdsSection,
  UserRole,
  WorkspacePayload,
} from '../domain/types.ts';

// Strictly in-memory session token (never written to localStorage or sessionStorage)
let activeBearerToken: string | null = null;

export function setSessionToken(token: string | null): void {
  activeBearerToken = token;
}

export function getSessionToken(): string | null {
  return activeBearerToken;
}

export interface BootstrapStatusResponse {
  storageMode: StorageMode;
  adminClaimed: boolean;
  adminBootstrapEnvConfigured: boolean;
  sandboxAvailable: boolean;
  sandboxPersonas: SandboxPersonaPreview[];
}

export interface AuthResponse {
  token: string;
  authMode: 'PASSWORD' | 'SANDBOX_DEMO';
  user: SafeUser;
}

async function requestJson<T>(
  url: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.auth !== false && activeBearerToken) {
    headers['Authorization'] = `Bearer ${activeBearerToken}`;
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }
  return data;
}

export const api = {
  getBootstrapStatus: () =>
    requestJson<BootstrapStatusResponse>('/api/system/bootstrap-status', { auth: false }),

  bootstrapAdmin: (password: string) =>
    requestJson<AuthResponse>('/api/auth/bootstrap-admin', {
      method: 'POST',
      body: { password },
      auth: false,
    }),

  login: (email: string, password: string) =>
    requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    }),

  startSandboxSession: (userId: string) =>
    requestJson<AuthResponse>('/api/auth/sandbox-session', {
      method: 'POST',
      body: { userId },
      auth: false,
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  getWorkspace: () => requestJson<WorkspacePayload>('/api/workspace'),

  createProject: (input: {
    code: string;
    name: string;
    reraNumber: string;
    city: string;
    stateCode: string;
    stateName: string;
    projectType: Project['projectType'];
    budgetRupees: number;
    startDate: string;
    targetCompletionDate: string;
  }) =>
    requestJson<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: input,
    }),

  createEmployee: (input: {
    fullName: string;
    email: string;
    password: string;
    designation: string;
    role: UserRole;
    assignedProjectIds: string[];
  }) =>
    requestJson<{ employee: SafeUser }>('/api/employees', {
      method: 'POST',
      body: input,
    }),

  createPaymentRequest: (input: {
    projectId: string;
    costHeadId: string;
    vendorId: string;
    billNumber: string;
    workDescription: string;
    taxableRupees: number;
    gstRatePercent: GstRatePercent;
    tdsSection: TdsSection;
    retentionPercent: number;
  }) =>
    requestJson<{ paymentRequest: PaymentRequest }>('/api/payment-requests', {
      method: 'POST',
      body: input,
    }),

  decidePaymentRequest: (
    paymentId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes: string,
  ) =>
    requestJson<{ paymentRequest: PaymentRequest }>(
      `/api/payment-requests/${encodeURIComponent(paymentId)}/decision`,
      {
        method: 'POST',
        body: { decision, reviewNotes },
      },
    ),

  markPaymentPaid: (paymentId: string, utrReference: string) =>
    requestJson<{ paymentRequest: PaymentRequest }>(
      `/api/payment-requests/${encodeURIComponent(paymentId)}/mark-paid`,
      {
        method: 'POST',
        body: { utrReference },
      },
    ),

  proposeBudgetRevision: (input: {
    projectId: string;
    costHeadId: string;
    deltaRupees: number;
    justification: string;
  }) =>
    requestJson<{ budgetRevision: BudgetRevision }>('/api/budget-revisions', {
      method: 'POST',
      body: input,
    }),

  decideBudgetRevision: (
    revisionId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes: string,
  ) =>
    requestJson<{ budgetRevision: BudgetRevision }>(
      `/api/budget-revisions/${encodeURIComponent(revisionId)}/decision`,
      {
        method: 'POST',
        body: { decision, reviewNotes },
      },
    ),

  createDpr: (input: {
    projectId: string;
    reportDate: string;
    weather: SiteDpr['weather'];
    skilledLabourCount: number;
    unskilledLabourCount: number;
    concretePouredCum: number;
    steelConsumedMt: number;
    milestoneSummary: string;
    safetyIncidentCount: number;
  }) =>
    requestJson<{ dpr: SiteDpr }>('/api/dprs', {
      method: 'POST',
      body: input,
    }),
};
