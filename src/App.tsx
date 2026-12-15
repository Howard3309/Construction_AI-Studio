import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  ClipboardCheck,
  FileSpreadsheet,
  HardHat,
  IndianRupee,
  LogOut,
  Menu,
  Shield,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { getTodayISTDateString } from './domain/finance.ts';
import { ROLE_LABELS, authorizeAction } from './domain/rbac.ts';
import { summarizeComplianceItems } from './domain/vendors.ts';
import type { WorkspacePayload } from './domain/types.ts';
import {
  type AuthResponse,
  type BootstrapStatusResponse,
  api,
  setFirestoreMode,
  setSessionToken,
} from './lib/api.ts';
import { auth } from './lib/firebase.ts';
import { AuditSection } from './components/AuditSection.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { BudgetSection } from './components/BudgetSection.tsx';
import { OverviewSection } from './components/OverviewSection.tsx';
import { PaymentsSection } from './components/PaymentsSection.tsx';
import { SiteProgressSection } from './components/SiteProgressSection.tsx';
import { TeamSection } from './components/TeamSection.tsx';
import { VendorsSection } from './components/VendorsSection.tsx';

type NavTab = 'OVERVIEW' | 'PAYMENTS' | 'BUDGET' | 'VENDORS' | 'DPR' | 'TEAM' | 'AUDIT';

const TAB_META: Record<NavTab, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  OVERVIEW: { label: 'Portfolio Overview', icon: Building2 },
  PAYMENTS: { label: 'Payments & GST', icon: IndianRupee },
  BUDGET: { label: 'Budget Control', icon: FileSpreadsheet },
  VENDORS: { label: 'Suppliers & Contractors', icon: Truck },
  DPR: { label: 'Site Progress', icon: HardHat },
  TEAM: { label: 'Team & Access', icon: Users },
  AUDIT: { label: 'Audit Trail', icon: Shield },
};

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapStatusResponse | null>(null);
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [authMode, setAuthMode] = useState<'FIREBASE_GOOGLE' | 'PASSWORD' | 'SANDBOX_DEMO' | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState<NavTab>('OVERVIEW');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('ALL');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState<string | null>(null);

  const loadBootstrap = useCallback(async () => {
    const status = await api.getBootstrapStatus();
    setBootstrap(status);
    return status;
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const data = await api.getWorkspace();
    setWorkspace(data);
    setSelectedProjectId((prev) =>
      prev === 'ALL' || data.projects.some((p) => p.id === prev) ? prev : 'ALL',
    );
  }, []);

  const handleAuthenticated = useCallback(
    async (authResp: AuthResponse) => {
      setFirestoreMode(false);
      setSessionToken(authResp.token);
      setAuthMode(authResp.authMode);
      setSelectedProjectId('ALL');
      setActiveTab('OVERVIEW');
      await refreshWorkspace();
    },
    [refreshWorkspace],
  );

  const handleGoogleSignedIn = useCallback(async () => {
    setFirestoreMode(true);
    setAuthMode('FIREBASE_GOOGLE');
    setSelectedProjectId('ALL');
    setActiveTab('OVERVIEW');
    await refreshWorkspace();
  }, [refreshWorkspace]);

  useEffect(() => {
    let cancelled = false;
    let bootstrapPromise: Promise<BootstrapStatusResponse> | null = null;

    const getOrLoadBootstrap = () => {
      if (!bootstrapPromise) {
        bootstrapPromise = loadBootstrap();
      }
      return bootstrapPromise;
    };

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      try {
        const status = await getOrLoadBootstrap();
        if (cancelled) return;

        if (fbUser && fbUser.emailVerified) {
          setFirestoreMode(true);
          setAuthMode('FIREBASE_GOOGLE');
          await refreshWorkspace();
        } else {
          const params = new URLSearchParams(window.location.search);
          if (params.get('autostart') === '1' && status.sandboxAvailable) {
            const defaultPersona = status.sandboxPersonas[0];
            if (defaultPersona) {
              const authResp = await api.startSandboxSession(defaultPersona.userId);
              if (!cancelled) {
                await handleAuthenticated(authResp);
              }
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setFatalError(
            err instanceof Error ? err.message : 'Unable to reach RAJBUILD OS workspace.',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [loadBootstrap, handleAuthenticated, refreshWorkspace]);

  const handleSignOut = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout network error and clear local memory session
    }
    setFirestoreMode(false);
    setSessionToken(null);
    setWorkspace(null);
    setAuthMode(null);
    setMobileNavOpen(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
        <div className="text-sm text-slate-600">Loading RAJBUILD OS workspace...</div>
      </div>
    );
  }

  if (fatalError || !bootstrap) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 space-y-3">
          <h1 className="text-base font-semibold text-slate-900">Service Unavailable</h1>
          <p className="text-sm text-slate-600">{fatalError ?? 'Unable to initialize session.'}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] rounded-md"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <AuthScreen
        bootstrap={bootstrap}
        onAuthenticated={handleAuthenticated}
        onGoogleSignedIn={handleGoogleSignedIn}
        onBootstrapChanged={() => {
          void loadBootstrap();
        }}
      />
    );
  }

  const canViewAudit = authorizeAction({
    user: workspace.currentUser,
    action: 'VIEW_AUDIT_LOGS',
    targetCompanyId: workspace.company.id,
  }).allowed;

  const visibleTabs: NavTab[] = canViewAudit
    ? ['OVERVIEW', 'PAYMENTS', 'BUDGET', 'VENDORS', 'DPR', 'TEAM', 'AUDIT']
    : ['OVERVIEW', 'PAYMENTS', 'BUDGET', 'VENDORS', 'DPR', 'TEAM'];

  const pendingBillsCount = workspace.paymentRequests.filter(
    (p) => p.status === 'PENDING_APPROVAL',
  ).length;
  const pendingRevisionsCount = workspace.budgetRevisions.filter(
    (b) => b.status === 'PENDING_APPROVAL',
  ).length;
  const pendingApprovalsCount = pendingBillsCount + pendingRevisionsCount;
  const overdueComplianceCount = summarizeComplianceItems(
    workspace.vendorComplianceItems,
    getTodayISTDateString(),
  ).overdueCount;

  const activeProject =
    selectedProjectId === 'ALL'
      ? null
      : workspace.projects.find((p) => p.id === selectedProjectId) ?? null;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0F172A] text-slate-200">
      <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 bg-amber-600 text-white flex items-center justify-center font-semibold text-xs rounded shrink-0">
            RB
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white tracking-tight truncate">
              RAJBUILD OS
            </div>
            <div className="text-[11px] text-slate-400 truncate">{workspace.company.name}</div>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-2 text-slate-400 hover:text-white"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Workspace navigation" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
        {visibleTabs.map((tab) => {
          const Icon = TAB_META[tab].icon;
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setActiveTab(tab);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 text-sm rounded-md transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-800 text-white font-medium'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span>{TAB_META[tab].label}</span>
              </span>
              {tab === 'PAYMENTS' && pendingBillsCount > 0 && (
                <span className="text-xs font-mono tabular-nums text-amber-400">
                  {pendingBillsCount}
                </span>
              )}
              {tab === 'BUDGET' && pendingRevisionsCount > 0 && (
                <span className="text-xs font-mono tabular-nums text-amber-400">
                  {pendingRevisionsCount}
                </span>
              )}
              {tab === 'VENDORS' && overdueComplianceCount > 0 && (
                <span className="text-xs font-mono tabular-nums text-red-400">
                  {overdueComplianceCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Account & Tenant Governance Footer */}
      <div className="p-4 border-t border-slate-800 space-y-3">
        <div className="text-xs space-y-0.5">
          <div className="font-medium text-white truncate">{workspace.currentUser.fullName}</div>
          <div className="text-slate-400 truncate">{ROLE_LABELS[workspace.currentUser.role]}</div>
          <div className="text-[11px] text-slate-500 font-mono truncate">
            {workspace.currentUser.email}
          </div>
        </div>

        <button
          type="button"
          onClick={handleSignOut}
          className="w-full px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md inline-flex items-center justify-center gap-2 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Switch User / Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-full">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Dismiss navigation backdrop"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-slate-900/50"
          />
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean 3-Zone Workspace Top Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Mobile Menu Trigger + Breadcrumb */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-700 hover:bg-slate-100 rounded-md"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline font-semibold text-slate-900 whitespace-nowrap truncate">
                {workspace.company.name}
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-slate-300">
                /
              </span>
              <h1 className="font-semibold sm:font-medium text-slate-900 sm:text-slate-600 whitespace-nowrap truncate">
                {TAB_META[activeTab].label}
              </h1>
            </div>
          </div>

          {/* Zone 2 & 3: Project Scope Selector + Approval Quick Jump */}
          <div className="flex items-center gap-3 shrink-0">
            <label htmlFor="workspace-project-scope" className="sr-only">
              Filter workspace by project
            </label>
            <select
              id="workspace-project-scope"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-300 rounded-md max-w-[180px] sm:max-w-[260px] truncate"
            >
              <option value="ALL">
                All Assigned Projects ({workspace.projects.length})
              </option>
              {workspace.projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.code} — {proj.name}
                </option>
              ))}
            </select>

            {pendingApprovalsCount > 0 && activeTab !== 'PAYMENTS' && (
              <button
                type="button"
                onClick={() => setActiveTab('PAYMENTS')}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-md whitespace-nowrap transition-colors"
              >
                <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Review Queue ({pendingApprovalsCount})</span>
              </button>
            )}
          </div>
        </header>

        {/* Subtle Unboxed Data Provenance Context Bar (Honors Engineering Standard #7: Distinguish Demo vs Live) */}
        <div className="px-4 sm:px-8 py-2.5 border-b border-slate-200/80 bg-[#F8F9FA] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {workspace.storageMode === 'FIRESTORE'
                ? 'Persistent Cloud Database'
                : workspace.storageMode === 'POSTGRESQL'
                  ? 'Live PostgreSQL Database'
                  : 'Local Sandbox Mode (Seeded Demo Data + Live Session Entries)'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Scope: {activeProject ? `${activeProject.code} (${activeProject.city})` : `${workspace.projects.length} assigned project(s)`}
            </span>
            {authMode === 'SANDBOX_DEMO' && (
              <>
                <span aria-hidden="true">·</span>
                <span>Role Preview Session</span>
              </>
            )}
          </div>
          <div className="font-mono text-[11px] text-slate-500">
            INR (₹) · GSTIN {workspace.company.gstin} · Asia/Kolkata (IST)
          </div>
        </div>

        {/* Main Workspace Canvas */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'OVERVIEW' && (
            <OverviewSection
              workspace={workspace}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onNavigateTab={setActiveTab}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeTab === 'PAYMENTS' && (
            <PaymentsSection
              workspace={workspace}
              selectedProjectId={selectedProjectId}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeTab === 'BUDGET' && (
            <BudgetSection
              workspace={workspace}
              selectedProjectId={selectedProjectId}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeTab === 'VENDORS' && (
            <VendorsSection
              workspace={workspace}
              selectedProjectId={selectedProjectId}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeTab === 'DPR' && (
            <SiteProgressSection
              workspace={workspace}
              selectedProjectId={selectedProjectId}
              onRefresh={refreshWorkspace}
            />
          )}

          {activeTab === 'TEAM' && (
            <TeamSection workspace={workspace} onRefresh={refreshWorkspace} />
          )}

          {activeTab === 'AUDIT' && (
            <AuditSection workspace={workspace} selectedProjectId={selectedProjectId} />
          )}
        </main>
      </div>
    </div>
  );
}
