import React, { useState } from 'react';
import { Building2, Database, KeyRound, ShieldCheck, Users } from 'lucide-react';
import { ROLE_LABELS } from '../domain/rbac.ts';
import type { SandboxPersonaPreview } from '../domain/types.ts';
import type { AuthResponse, BootstrapStatusResponse } from '../lib/api.ts';
import { api } from '../lib/api.ts';
import { signInWithGoogle } from '../lib/firebase.ts';

interface AuthScreenProps {
  bootstrap: BootstrapStatusResponse;
  onAuthenticated: (auth: AuthResponse) => void;
  onGoogleSignedIn: () => Promise<void>;
  onBootstrapChanged: () => void;
}

type AuthTab = 'CLOUD_GOOGLE' | 'SIGN_IN' | 'CLAIM_ADMIN' | 'SANDBOX_ROLES';

export function AuthScreen({
  bootstrap,
  onAuthenticated,
  onGoogleSignedIn,
  onBootstrapChanged,
}: AuthScreenProps) {
  const [activeTab, setActiveTab] = useState<AuthTab>('CLOUD_GOOGLE');
  const [email, setEmail] = useState('rajesh.sharma@rajenterprises.in');
  const [password, setPassword] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [claimConfirm, setClaimConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your work email and password.');
      return;
    }
    setBusy(true);
    try {
      const auth = await api.login(email.trim(), password);
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (claimPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (claimPassword !== claimConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const auth = await api.bootstrapAdmin(claimPassword);
      onBootstrapChanged();
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to configure admin password.');
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxSelect = async (persona: SandboxPersonaPreview) => {
    setError(null);
    setBusy(true);
    try {
      const auth = await api.startSandboxSession(persona.userId);
      onAuthenticated(auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start sandbox session.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      await onGoogleSignedIn();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (message.includes('auth/popup-closed-by-user')) {
        setError('Sign-in popup was closed before completing authentication.');
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const groupedPersonas = bootstrap.sandboxPersonas.reduce<Record<string, SandboxPersonaPreview[]>>(
    (acc, persona) => {
      const list = acc[persona.companyName] ?? [];
      list.push(persona);
      acc[persona.companyName] = list;
      return acc;
    },
    {},
  );

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col lg:flex-row">
      {/* Left Architectural Brand Column */}
      <aside className="lg:w-[44%] bg-[#0F172A] text-slate-100 p-7 sm:p-10 lg:p-10 xl:p-12 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-amber-600 text-white flex items-center justify-center font-semibold text-sm tracking-tight rounded">
              RB
            </div>
            <div>
              <p className="font-semibold text-lg tracking-tight text-white">RAJBUILD OS</p>
              <p className="text-xs text-slate-400">by RAJ ENTERPRISES</p>
            </div>
          </div>

          <h1 className="mt-8 text-2xl sm:text-3xl xl:text-[34px] font-semibold tracking-tight text-white leading-tight max-w-md">
            Financial control and site governance for Indian real estate developers.
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Built for multi-project engineering teams requiring strict tenant isolation,
            deterministic INR, GST, and TDS calculations, maker-checker approvals, and an immutable
            audit trail in India Standard Time.
          </p>

          <div className="mt-7 pt-6 border-t border-slate-800 space-y-4 max-w-md">
            <div>
              <h2 className="text-sm font-semibold text-white">Multi-tenant and project-scoped RBAC</h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Permissions are verified on the server for every API call. Site engineers and
                project managers only access projects explicitly assigned to them.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Deterministic INR, GST and TDS engine</h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Exact integer-paise arithmetic for intra-state CGST/SGST vs. inter-state IGST,
                Income Tax Sec 194C/194J TDS, and works-contract retention money.
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Human maker-checker approval</h2>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                RA bills and BOQ budget amendments require dual-control sign-off before disbursement
                or budget revision takes effect.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-8 pt-5 border-t border-slate-800 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
          <span>
            Storage:{' '}
            {bootstrap.storageMode === 'FIRESTORE'
              ? 'Persistent Cloud Database'
              : bootstrap.storageMode === 'POSTGRESQL'
                ? 'Live PostgreSQL'
                : 'Local Sandbox Mode'}
          </span>
          <span aria-hidden="true">·</span>
          <span>Currency: INR (₹)</span>
          <span aria-hidden="true">·</span>
          <span>Timezone: Asia/Kolkata (IST)</span>
        </div>
      </aside>

      {/* Right Interactive Sign-In Column */}
      <main className="flex-1 flex items-center justify-center p-5 sm:p-8 lg:p-10">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg p-6 sm:p-7">
          <div className="flex flex-col gap-1">
            <h2 className="text-xl font-semibold text-slate-900">Employee Workspace Access</h2>
            <p className="text-sm text-slate-600">
              Sign in with your individual employee credentials or inspect role-scoped permissions in
              sandbox mode.
            </p>
          </div>

          {/* Mode Tabs */}
          <div
            role="tablist"
            aria-label="Authentication methods"
            className="mt-6 flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'CLOUD_GOOGLE'}
              onClick={() => {
                setActiveTab('CLOUD_GOOGLE');
                setError(null);
              }}
              className={`flex-1 px-3 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                activeTab === 'CLOUD_GOOGLE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cloud Workspace
            </button>
            {bootstrap.sandboxAvailable && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'SANDBOX_ROLES'}
                onClick={() => {
                  setActiveTab('SANDBOX_ROLES');
                  setError(null);
                }}
                className={`flex-1 px-3 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                  activeTab === 'SANDBOX_ROLES'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sandbox Preview
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'SIGN_IN'}
              onClick={() => {
                setActiveTab('SIGN_IN');
                setError(null);
              }}
              className={`flex-1 px-3 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                activeTab === 'SIGN_IN'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Local Login
            </button>
            {!bootstrap.adminClaimed && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'CLAIM_ADMIN'}
                onClick={() => {
                  setActiveTab('CLAIM_ADMIN');
                  setError(null);
                }}
                className={`flex-1 px-3 py-2 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                  activeTab === 'CLAIM_ADMIN'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Admin Setup
              </button>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
            >
              {error}
            </div>
          )}

          {/* Tab 0: Persistent Cloud Workspace via Google Sign-In */}
          {activeTab === 'CLOUD_GOOGLE' && (
            <div className="mt-6 space-y-5">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Database className="w-4 h-4 text-amber-700" aria-hidden="true" />
                  <span>Persistent Multi-Tenant Cloud Workspace</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Sign in with your verified Google account to persist projects, BOQ cost heads,
                  GSTIN-verified suppliers, vendor ratings, statutory compliance trackers, RA bills,
                  site DPRs, and immutable audit logs across sessions and devices.
                </p>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full px-4 py-3 text-sm font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md flex items-center justify-center gap-2.5 transition-colors"
              >
                <ShieldCheck className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <span>{busy ? 'Connecting to Cloud Workspace...' : 'Sign in with Google'}</span>
              </button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Your tenant workspace is isolated under hardened Firestore security rules enforcing
                verified identity, project-scoped RBAC, maker-checker approvals, and append-only
                audit trails.
              </p>
            </div>
          )}

          {/* Tab 1: Sandbox Role Preview */}
          {activeTab === 'SANDBOX_ROLES' && bootstrap.sandboxAvailable && (
            <div className="mt-6 space-y-6">
              <p className="text-xs text-slate-600 leading-relaxed">
                Local Sandbox Mode contains seeded <strong>Demo</strong> records for two independent
                tenants so you can verify server-enforced tenant boundaries, project scoping, and
                maker-checker approvals. Any new bills, budgets, or DPRs you submit are marked{' '}
                <strong>Live</strong>.
              </p>

              {Object.entries(groupedPersonas).map(([companyName, personas]) => (
                <div key={companyName} className="space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    <span>{companyName}</span>
                  </div>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                    {personas.map((persona) => (
                      <div
                        key={persona.userId}
                        className="p-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                            <span className="truncate">{persona.fullName}</span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-xs font-medium text-amber-800 whitespace-nowrap">
                              {ROLE_LABELS[persona.role]}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                            <span className="font-mono">{persona.email}</span>
                            <span aria-hidden="true">·</span>
                            <span>{persona.scopeSummary}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSandboxSelect(persona)}
                          aria-label={`Enter workspace as ${persona.fullName} (${ROLE_LABELS[persona.role]})`}
                          className="px-3.5 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 transition-colors"
                        >
                          Sign In
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Tab 2: Individual Employee Sign-In */}
          {activeTab === 'SIGN_IN' && (
            <form onSubmit={handleSignIn} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Work Email
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.in"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 focus:border-amber-600"
                />
              </div>
              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 focus:border-amber-600"
                />
              </div>

              {!bootstrap.adminClaimed && (
                <p className="text-xs text-slate-500">
                  No Company Admin password has been claimed yet. Switch to{' '}
                  <button
                    type="button"
                    onClick={() => setActiveTab('CLAIM_ADMIN')}
                    className="text-amber-800 underline font-medium"
                  >
                    First-Run Admin Setup
                  </button>{' '}
                  to set your password for <span className="font-mono">rajesh.sharma@rajenterprises.in</span>.
                </p>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full px-4 py-2.5 text-sm font-medium text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-md flex items-center justify-center gap-2 transition-colors"
              >
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                <span>{busy ? 'Signing in...' : 'Sign In'}</span>
              </button>
            </form>
          )}

          {/* Tab 3: First-Run Admin Claim */}
          {activeTab === 'CLAIM_ADMIN' && !bootstrap.adminClaimed && (
            <form onSubmit={handleClaimAdmin} className="mt-6 space-y-4">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-700" aria-hidden="true" />
                  <span>One-time Company Admin password setup</span>
                </div>
                <p>
                  Sets a server-side scrypt-hashed password for{' '}
                  <span className="font-mono font-medium">rajesh.sharma@rajenterprises.in</span>{' '}
                  (Managing Director · RAJ ENTERPRISES). Once claimed, this setup form locks
                  automatically.
                </p>
              </div>
              <div>
                <label
                  htmlFor="claim-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  New Admin Password (minimum 8 characters)
                </label>
                <input
                  id="claim-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={claimPassword}
                  onChange={(e) => setClaimPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 focus:border-amber-600"
                />
              </div>
              <div>
                <label
                  htmlFor="claim-confirm"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="claim-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={claimConfirm}
                  onChange={(e) => setClaimConfirm(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600 focus:border-amber-600"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full px-4 py-2.5 text-sm font-medium text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-md flex items-center justify-center gap-2 transition-colors"
              >
                <Users className="w-4 h-4" aria-hidden="true" />
                <span>{busy ? 'Configuring...' : 'Claim Company Admin Account'}</span>
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
