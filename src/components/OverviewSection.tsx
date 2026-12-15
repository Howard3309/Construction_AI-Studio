import React, { useState } from 'react';
import { ArrowRight, Plus, X } from 'lucide-react';
import {
  calculateCostHeadUtilizations,
  formatINR,
  formatINRCompact,
  summarizePortfolioFinances,
} from '../domain/finance.ts';
import { authorizeAction } from '../domain/rbac.ts';
import type { Project, WorkspacePayload } from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface OverviewSectionProps {
  workspace: WorkspacePayload;
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onNavigateTab: (tab: 'OVERVIEW' | 'PAYMENTS' | 'BUDGET' | 'VENDORS' | 'DPR' | 'TEAM' | 'AUDIT') => void;
  onRefresh: () => Promise<void>;
}

const INDIAN_STATES: Array<{ code: string; name: string }> = [
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '24', name: 'Gujarat' },
  { code: '07', name: 'Delhi' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '09', name: 'Uttar Pradesh' },
];

export function OverviewSection({
  workspace,
  selectedProjectId,
  onSelectProject,
  onNavigateTab,
  onRefresh,
}: OverviewSectionProps) {
  const [showCreateProject, setShowCreateProject] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [reraNumber, setReraNumber] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState(workspace.company.stateCode);
  const [projectType, setProjectType] = useState<Project['projectType']>('RESIDENTIAL_HIGHRISE');
  const [budgetCrores, setBudgetCrores] = useState('25');
  const [startDate, setStartDate] = useState('2026-12-15');
  const [targetCompletionDate, setTargetCompletionDate] = useState('2029-06-30');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const scopedProjects =
    selectedProjectId === 'ALL'
      ? workspace.projects
      : workspace.projects.filter((p) => p.id === selectedProjectId);

  const scopedProjectIds = new Set(scopedProjects.map((p) => p.id));
  const scopedPayments = workspace.paymentRequests.filter((p) => scopedProjectIds.has(p.projectId));
  const scopedCostHeads = workspace.costHeads.filter((ch) => scopedProjectIds.has(ch.projectId));
  const scopedPendingRevisions = workspace.budgetRevisions.filter(
    (br) => scopedProjectIds.has(br.projectId) && br.status === 'PENDING_APPROVAL',
  );

  const summary = summarizePortfolioFinances(scopedProjects, scopedPayments);
  const costHeadStats = calculateCostHeadUtilizations(scopedCostHeads, scopedPayments);
  const pendingBills = scopedPayments.filter((p) => p.status === 'PENDING_APPROVAL');

  const canCreateProject = authorizeAction({
    user: workspace.currentUser,
    action: 'MANAGE_COMPANY_PROJECTS',
    targetCompanyId: workspace.company.id,
  }).allowed;

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const crores = Number(budgetCrores);
    if (!Number.isFinite(crores) || crores <= 0) {
      setFormError('Enter a valid positive project budget in Crores.');
      return;
    }
    const stateObj = INDIAN_STATES.find((s) => s.code === stateCode) ?? {
      code: stateCode,
      name: workspace.company.stateName,
    };

    setSubmitting(true);
    try {
      await api.createProject({
        code,
        name,
        reraNumber,
        city,
        stateCode: stateObj.code,
        stateName: stateObj.name,
        projectType,
        budgetRupees: Math.round(crores * 10_000_000),
        startDate,
        targetCompletionDate,
      });
      await onRefresh();
      setShowCreateProject(false);
      setCode('');
      setName('');
      setReraNumber('');
      setCity('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Executive KPI Strip — flat hairline divided grid */}
      <section aria-label="Financial summary">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Approved Revised Budget</p>
            <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {formatINRCompact(summary.totalRevisedBudgetPaise)}
            </p>
            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              {formatINR(summary.totalRevisedBudgetPaise)} · {scopedProjects.length} project
              {scopedProjects.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Certified & Paid Spend (Incl. GST)</p>
            <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {formatINRCompact(summary.totalApprovedAndPaidGrossPaise)}
            </p>
            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              {summary.utilizationPercent}% utilized · Paid Net{' '}
              {formatINRCompact(summary.totalPaidNetPaise)}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Pending Human Approvals</p>
            <p className="mt-2 text-2xl font-semibold text-amber-800 font-mono tabular-nums">
              {formatINRCompact(summary.totalPendingApprovalGrossPaise)}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {pendingBills.length} RA bill{pendingBills.length === 1 ? '' : 's'} ·{' '}
              {scopedPendingRevisions.length} budget amendment
              {scopedPendingRevisions.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-slate-500">Statutory Tax & Retention Ledger</p>
            <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {formatINRCompact(summary.totalInputGstCreditPaise)}
            </p>
            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              Input GST · TDS {formatINRCompact(summary.totalTdsPayablePaise)} · Retention{' '}
              {formatINRCompact(summary.totalRetentionHeldPaise)}
            </p>
          </div>
        </div>
      </section>

      {/* Active Projects Portfolio Table */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Assigned Construction Projects
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tenant: {workspace.company.legalName} · GSTIN{' '}
              <span className="font-mono">{workspace.company.gstin}</span>
            </p>
          </div>

          {canCreateProject && (
            <button
              type="button"
              onClick={() => setShowCreateProject((prev) => !prev)}
              className="px-3.5 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {showCreateProject ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Close Form</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Register Project</span>
                </>
              )}
            </button>
          )}
        </div>

        {showCreateProject && canCreateProject && (
          <form
            onSubmit={handleCreateProject}
            className="p-6 bg-slate-50 border-b border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Register New Project under {workspace.company.name}
              </h3>
              <span className="text-xs text-slate-500">Creates Live project & baseline BOQ heads</span>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label htmlFor="prj-code" className="block text-xs font-medium text-slate-700 mb-1">
                  Project Code
                </label>
                <input
                  id="prj-code"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="RAJ-MUM-03"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="prj-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Project Name
                </label>
                <input
                  id="prj-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Raj Heights — Commercial Plaza"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="prj-rera" className="block text-xs font-medium text-slate-700 mb-1">
                  RERA Registration No.
                </label>
                <input
                  id="prj-rera"
                  required
                  value={reraNumber}
                  onChange={(e) => setReraNumber(e.target.value)}
                  placeholder="P51800059210"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label htmlFor="prj-city" className="block text-xs font-medium text-slate-700 mb-1">
                  City / Location
                </label>
                <input
                  id="prj-city"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Navi Mumbai"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="prj-state" className="block text-xs font-medium text-slate-700 mb-1">
                  GST State Jurisdiction
                </label>
                <select
                  id="prj-state"
                  value={stateCode}
                  onChange={(e) => setStateCode(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="prj-type" className="block text-xs font-medium text-slate-700 mb-1">
                  Asset Class
                </label>
                <select
                  id="prj-type"
                  value={projectType}
                  onChange={(e) => setProjectType(e.target.value as Project['projectType'])}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  <option value="RESIDENTIAL_HIGHRISE">Residential High-Rise</option>
                  <option value="COMMERCIAL_PARK">Commercial Office Park</option>
                  <option value="INDUSTRIAL_LOGISTICS">Industrial Logistics Park</option>
                  <option value="VILLA_TOWNSHIP">Plotted Villa Township</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="prj-budget"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Approved Budget (₹ Crores)
                </label>
                <input
                  id="prj-budget"
                  type="number"
                  step="0.5"
                  min="0.1"
                  required
                  value={budgetCrores}
                  onChange={(e) => setBudgetCrores(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="prj-start" className="block text-xs font-medium text-slate-700 mb-1">
                  Commencement Date
                </label>
                <input
                  id="prj-start"
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label htmlFor="prj-end" className="block text-xs font-medium text-slate-700 mb-1">
                  RERA Target Completion
                </label>
                <input
                  id="prj-end"
                  type="date"
                  required
                  value={targetCompletionDate}
                  onChange={(e) => setTargetCompletionDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateProject(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
              >
                {submitting ? 'Creating Project...' : 'Create Project'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                <th className="py-3 px-6">Project & RERA ID</th>
                <th className="py-3 px-4">Location</th>
                <th className="py-3 px-4 text-right">Revised Budget</th>
                <th className="py-3 px-4 text-right">Certified Spend</th>
                <th className="py-3 px-4 text-right">Physical Progress</th>
                <th className="py-3 px-4">Origin</th>
                <th className="py-3 px-6 text-right">Scope</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {workspace.projects.map((project) => {
                const projectBills = workspace.paymentRequests.filter(
                  (p) => p.projectId === project.id && (p.status === 'APPROVED' || p.status === 'PAID'),
                );
                const certifiedGross = projectBills.reduce(
                  (sum, b) => sum + b.grossInvoicePaise,
                  0,
                );
                const isSelected = selectedProjectId === project.id;

                return (
                  <tr
                    key={project.id}
                    className={`hover:bg-slate-50 transition-colors ${
                      isSelected ? 'bg-amber-50/40' : ''
                    }`}
                  >
                    <td className="py-3.5 px-6">
                      <div className="font-medium text-slate-900">{project.name}</div>
                      <div className="text-xs text-slate-500 font-mono mt-0.5">
                        {project.code} · RERA {project.reraNumber}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 text-xs">
                      <div>{project.city}</div>
                      <div className="text-slate-400">
                        {project.stateName} ({project.stateCode})
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {formatINRCompact(project.revisedBudgetPaise)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatINRCompact(certifiedGross)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                      {project.physicalProgressPercent}%
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500">
                      {project.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                    </td>
                    <td className="py-3.5 px-6 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectProject(isSelected ? 'ALL' : project.id)}
                        className="text-xs font-medium text-amber-800 hover:text-amber-950 whitespace-nowrap"
                      >
                        {isSelected ? 'Show All' : 'Focus Project'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom 2-Column Split: BOQ Budget Utilization & Pending Approvals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">BOQ Cost Head Utilization</h2>
            <button
              type="button"
              onClick={() => onNavigateTab('BUDGET')}
              className="text-xs font-medium text-amber-800 hover:text-amber-950 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>Budget Control</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="divide-y divide-slate-200 flex-1">
            {costHeadStats.map(({ costHead, certifiedGrossPaise, utilizationPercent, isOverBudget }) => {
              const proj = workspace.projects.find((p) => p.id === costHead.projectId);
              const clampedWidth = Math.min(100, Math.max(0, utilizationPercent));
              return (
                <div key={costHead.id} className="px-6 py-4">
                  <div className="flex items-baseline justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {costHead.costCode} — {costHead.title}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {proj?.code} · Revised {formatINRCompact(costHead.revisedBudgetPaise)}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p
                        className={`text-sm font-medium ${
                          isOverBudget ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {formatINRCompact(certifiedGrossPaise)}
                      </p>
                      <p className="text-xs text-slate-500">{utilizationPercent}% certified</p>
                    </div>
                  </div>
                  <div className="mt-2.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        isOverBudget ? 'bg-red-600' : 'bg-[#0F172A]'
                      }`}
                      style={{ width: `${clampedWidth}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Action Queue</h2>
            <button
              type="button"
              onClick={() => onNavigateTab('PAYMENTS')}
              className="text-xs font-medium text-amber-800 hover:text-amber-950 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <span>All Payments</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="divide-y divide-slate-200 flex-1">
            {pendingBills.length === 0 && scopedPendingRevisions.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                All RA bills and budget amendments in this scope have been reviewed.
              </div>
            ) : (
              <>
                {pendingBills.map((bill) => {
                  const vendor = workspace.vendors.find((v) => v.id === bill.vendorId);
                  return (
                    <div key={bill.id} className="px-6 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 font-mono">
                            {bill.billNumber}
                          </p>
                          <p className="text-xs text-slate-600 mt-0.5 truncate">
                            {vendor?.name ?? 'Vendor'}
                          </p>
                          <p className="text-xs text-slate-500 mt-1">
                            Submitted by {bill.submittedByName} · Pending Human Approval
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className="text-sm font-semibold text-amber-800">
                            {formatINRCompact(bill.netPayablePaise)}
                          </p>
                          <p className="text-xs text-slate-500">Net Payable</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {scopedPendingRevisions.map((rev) => {
                  const head = workspace.costHeads.find((ch) => ch.id === rev.costHeadId);
                  return (
                    <div key={rev.id} className="px-6 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 font-mono">
                            {rev.revisionNumber}
                          </p>
                          <p className="text-xs text-slate-600 mt-0.5 truncate">
                            {head ? `${head.costCode} — ${head.title}` : 'BOQ Head'}
                          </p>
                          <p className="text-xs text-slate-500 mt-1">
                            Budget Amendment · Proposed by {rev.submittedByName}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className="text-sm font-semibold text-amber-800">
                            {rev.deltaPaise > 0 ? '+' : ''}
                            {formatINRCompact(rev.deltaPaise)}
                          </p>
                          <p className="text-xs text-slate-500">Delta</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
