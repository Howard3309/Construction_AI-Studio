import type {
  BudgetRevision,
  ComplianceCategory,
  ComplianceItemStatus,
  ContractorType,
  GstinVerificationResult,
  GstnGatewayStatus,
  GstRatePercent,
  GstrFilingDetailsResult,
  GstrFilingFrequencyResult,
  HsnLookupResult,
  PaymentRequest,
  Project,
  SafeUser,
  SandboxPersonaPreview,
  SiteDpr,
  StorageMode,
  TdsSection,
  UserRole,
  Vendor,
  VendorComplianceItem,
  VendorEvaluation,
  VendorRoleType,
  WorkspacePayload,
} from '../domain/types.ts';
import { auth, signOutFirebase } from './firebase.ts';
import {
  addFirestoreVendorCompliance,
  addFirestoreVendorEvaluation,
  createFirestoreDpr,
  createFirestoreEmployee,
  createFirestorePaymentRequest,
  createFirestoreProject,
  createFirestoreVendor,
  decideFirestoreBudgetRevision,
  decideFirestorePaymentRequest,
  getFirestoreCompanyStateCode,
  getFirestoreVendorById,
  loadFirestoreWorkspace,
  markFirestorePaymentPaid,
  persistFirestoreVendorGstinVerification,
  proposeFirestoreBudgetRevision,
  updateFirestoreVendorComplianceStatus,
} from './firestoreStore.ts';

// Strictly in-memory session state (never written to localStorage or sessionStorage)
let activeBearerToken: string | null = null;
let firestoreModeEnabled = false;
let cachedGstnGateway: GstnGatewayStatus = {
  configured: false,
  activeProvider: 'NONE',
  appyflowConfigured: false,
  gstnDirectConfigured: false,
  protocolVersion: 'v1.1',
  missingEnvVars: [],
};

export function setSessionToken(token: string | null): void {
  activeBearerToken = token;
}

export function getSessionToken(): string | null {
  return activeBearerToken;
}

export function setFirestoreMode(enabled: boolean): void {
  firestoreModeEnabled = enabled;
  if (enabled) {
    activeBearerToken = null;
  }
}

export function isFirestoreMode(): boolean {
  return firestoreModeEnabled;
}

export interface BootstrapStatusResponse {
  storageMode: StorageMode;
  gstnGateway?: GstnGatewayStatus;
  adminClaimed: boolean;
  adminBootstrapEnvConfigured: boolean;
  sandboxAvailable: boolean;
  sandboxPersonas: SandboxPersonaPreview[];
}

export interface AuthResponse {
  token: string;
  authMode: 'PASSWORD' | 'SANDBOX_DEMO' | 'FIREBASE_GOOGLE';
  user: SafeUser;
}

async function resolveBearerToken(): Promise<string | null> {
  if (firestoreModeEnabled && auth.currentUser) {
    return auth.currentUser.getIdToken();
  }
  return activeBearerToken;
}

async function requestJson<T>(
  url: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.auth !== false) {
    const token = await resolveBearerToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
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
  getBootstrapStatus: async (): Promise<BootstrapStatusResponse> => {
    const status = await requestJson<BootstrapStatusResponse>('/api/system/bootstrap-status', {
      auth: false,
    });
    if (status.gstnGateway) {
      cachedGstnGateway = status.gstnGateway;
    }
    return status;
  },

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

  logout: async (): Promise<{ ok: boolean }> => {
    if (firestoreModeEnabled) {
      firestoreModeEnabled = false;
      await signOutFirebase();
      return { ok: true };
    }
    return requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    });
  },

  getWorkspace: async (): Promise<WorkspacePayload> => {
    if (firestoreModeEnabled) {
      return loadFirestoreWorkspace(cachedGstnGateway);
    }
    return requestJson<WorkspacePayload>('/api/workspace');
  },

  createProject: async (input: {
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
  }) => {
    if (firestoreModeEnabled) {
      return createFirestoreProject(input);
    }
    return requestJson<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: input,
    });
  },

  createEmployee: async (input: {
    fullName: string;
    email: string;
    password: string;
    designation: string;
    role: UserRole;
    assignedProjectIds: string[];
  }) => {
    if (firestoreModeEnabled) {
      return createFirestoreEmployee({
        fullName: input.fullName,
        email: input.email,
        designation: input.designation,
        role: input.role,
        assignedProjectIds: input.assignedProjectIds,
      });
    }
    return requestJson<{ employee: SafeUser }>('/api/employees', {
      method: 'POST',
      body: input,
    });
  },

  createPaymentRequest: async (input: {
    projectId: string;
    costHeadId: string;
    vendorId: string;
    billNumber: string;
    workDescription: string;
    taxableRupees: number;
    gstRatePercent: GstRatePercent;
    tdsSection: TdsSection;
    retentionPercent: number;
  }) => {
    if (firestoreModeEnabled) {
      return createFirestorePaymentRequest(input);
    }
    return requestJson<{ paymentRequest: PaymentRequest }>('/api/payment-requests', {
      method: 'POST',
      body: input,
    });
  },

  decidePaymentRequest: async (
    paymentId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes: string,
  ) => {
    if (firestoreModeEnabled) {
      return decideFirestorePaymentRequest(paymentId, decision, reviewNotes);
    }
    return requestJson<{ paymentRequest: PaymentRequest }>(
      `/api/payment-requests/${encodeURIComponent(paymentId)}/decision`,
      {
        method: 'POST',
        body: { decision, reviewNotes },
      },
    );
  },

  markPaymentPaid: async (paymentId: string, utrReference: string) => {
    if (firestoreModeEnabled) {
      return markFirestorePaymentPaid(paymentId, utrReference);
    }
    return requestJson<{ paymentRequest: PaymentRequest }>(
      `/api/payment-requests/${encodeURIComponent(paymentId)}/mark-paid`,
      {
        method: 'POST',
        body: { utrReference },
      },
    );
  },

  proposeBudgetRevision: async (input: {
    projectId: string;
    costHeadId: string;
    deltaRupees: number;
    justification: string;
  }) => {
    if (firestoreModeEnabled) {
      return proposeFirestoreBudgetRevision(input);
    }
    return requestJson<{ budgetRevision: BudgetRevision }>('/api/budget-revisions', {
      method: 'POST',
      body: input,
    });
  },

  decideBudgetRevision: async (
    revisionId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes: string,
  ) => {
    if (firestoreModeEnabled) {
      return decideFirestoreBudgetRevision(revisionId, decision, reviewNotes);
    }
    return requestJson<{ budgetRevision: BudgetRevision }>(
      `/api/budget-revisions/${encodeURIComponent(revisionId)}/decision`,
      {
        method: 'POST',
        body: { decision, reviewNotes },
      },
    );
  },

  createDpr: async (input: {
    projectId: string;
    reportDate: string;
    weather: SiteDpr['weather'];
    skilledLabourCount: number;
    unskilledLabourCount: number;
    concretePouredCum: number;
    steelConsumedMt: number;
    milestoneSummary: string;
    safetyIncidentCount: number;
  }) => {
    if (firestoreModeEnabled) {
      return createFirestoreDpr(input);
    }
    return requestJson<{ dpr: SiteDpr }>('/api/dprs', {
      method: 'POST',
      body: input,
    });
  },

  verifyGstin: async (input: { gstin?: string; vendorId?: string }) => {
    if (firestoreModeEnabled) {
      const companyStateCode = await getFirestoreCompanyStateCode();
      if (input.vendorId) {
        const vendor = await getFirestoreVendorById(input.vendorId);
        if (!vendor) {
          throw new Error('Vendor not found in your company.');
        }
        const liveResult = await requestJson<{ verification: GstinVerificationResult }>(
          '/api/vendors/verify-gstin',
          {
            method: 'POST',
            body: { gstin: vendor.gstin, companyStateCode },
          },
        );
        return persistFirestoreVendorGstinVerification(input.vendorId, liveResult.verification);
      }
      return requestJson<{ vendor?: Vendor; verification: GstinVerificationResult }>(
        '/api/vendors/verify-gstin',
        {
          method: 'POST',
          body: { gstin: input.gstin, companyStateCode },
        },
      );
    }

    return requestJson<{ vendor?: Vendor; verification: GstinVerificationResult }>(
      '/api/vendors/verify-gstin',
      {
        method: 'POST',
        body: input,
      },
    );
  },

  getGstFilingDetails: (input: { gstin: string; year: string }) =>
    requestJson<{ result: GstrFilingDetailsResult }>('/api/gst/filing-details', {
      method: 'POST',
      body: input,
    }),

  getGstFilingFrequency: (input: { gstin: string; year: string }) =>
    requestJson<{ result: GstrFilingFrequencyResult }>('/api/gst/filing-frequency', {
      method: 'POST',
      body: input,
    }),

  lookupHsnCode: (input: { hsnCode: string }) =>
    requestJson<{ result: HsnLookupResult }>('/api/gst/hsn-lookup', {
      method: 'POST',
      body: input,
    }),

  createVendor: async (input: {
    name: string;
    vendorRole: VendorRoleType;
    tradeCategory: string;
    gstin: string;
    contractorType: ContractorType;
    defaultTdsSection: TdsSection;
    contactPerson: string;
    contactPhone: string;
    contactEmail: string;
    msmeRegistered: boolean;
  }) => {
    if (firestoreModeEnabled) {
      return createFirestoreVendor(input);
    }
    return requestJson<{ vendor: Vendor; verification: GstinVerificationResult }>('/api/vendors', {
      method: 'POST',
      body: input,
    });
  },

  addVendorEvaluation: async (
    vendorId: string,
    input: {
      projectId?: string;
      qualityScore: number;
      timelinessScore: number;
      safetyScore: number;
      documentationScore: number;
      remarks: string;
    },
  ) => {
    if (firestoreModeEnabled) {
      return addFirestoreVendorEvaluation(vendorId, input);
    }
    return requestJson<{ evaluation: VendorEvaluation }>(
      `/api/vendors/${encodeURIComponent(vendorId)}/evaluations`,
      {
        method: 'POST',
        body: input,
      },
    );
  },

  addVendorCompliance: async (
    vendorId: string,
    input: {
      category: ComplianceCategory;
      title: string;
      dueDate: string;
      referenceNumber?: string;
      notes?: string;
    },
  ) => {
    if (firestoreModeEnabled) {
      return addFirestoreVendorCompliance(vendorId, input);
    }
    return requestJson<{ complianceItem: VendorComplianceItem }>(
      `/api/vendors/${encodeURIComponent(vendorId)}/compliance`,
      {
        method: 'POST',
        body: input,
      },
    );
  },

  updateVendorComplianceStatus: async (
    vendorId: string,
    itemId: string,
    input: {
      status: ComplianceItemStatus;
      referenceNumber?: string;
      dueDate?: string;
      notes?: string;
    },
  ) => {
    if (firestoreModeEnabled) {
      return updateFirestoreVendorComplianceStatus(vendorId, itemId, input);
    }
    return requestJson<{ complianceItem: VendorComplianceItem }>(
      `/api/vendors/${encodeURIComponent(vendorId)}/compliance/${encodeURIComponent(itemId)}/status`,
      {
        method: 'POST',
        body: input,
      },
    );
  },
};
