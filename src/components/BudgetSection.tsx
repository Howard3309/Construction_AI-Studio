import React, { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import {
  calculateCostHeadUtilizations,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
} from '../domain/finance.ts';
import { authorizeAction } from '../domain/rbac.ts';
import type { WorkspacePayload } from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface BudgetSectionProps {
  workspace: WorkspacePayload;
  selectedProjectId: string;
  onRefresh: () => Promise<void>;
}

export function BudgetSection({
  workspace,
  selectedProjectId,
  onRefresh,
}: BudgetSectionProps) {
  const [showProposalForm, setShowProposalForm] = useState(false);
  const defaultProjectId =
    selectedProjectId !== 'ALL' ? selectedProjectId : workspace.projects[0]?.id ?? '';
  const [projectId, setProjectId] = useState(defaultProjectId);
  const projectHeads = workspace.costHeads.filter((ch) => ch.projectId === projectId);
  const [costHeadId, setCostHeadId] = useState(projectHeads[0]?.id ?? '');
  const [deltaLakhs, setDeltaLakhs] = useState('25');
  const [justification, setJustification] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const activeCostHeadId = projectHeads.some((ch) => ch.id === costHeadId)
    ? costHeadId
    : projectHeads[0]?.id ?? '';

  const scopedHeads = workspace.costHeads.filter(
    (ch) => selectedProjectId === 'ALL' || ch.projectId === selectedProjectId,
  );
  const scopedPayments = workspace.paymentRequests.filter(
    (p) => selectedProjectId === 'ALL' || p.projectId === selectedProjectId,
  );
  const scopedRevisions = workspace.budgetRevisions.filter(
    (br) => selectedProjectId === 'ALL' || br.projectId === selectedProjectId,
  );

  const utilizations = calculateCostHeadUtilizations(scopedHeads, scopedPayments);

  const canProposeRevision = workspace.projects.some(
    (p) =>
      authorizeAction({
        user: workspace.currentUser,
        action: 'PROPOSE_BUDGET_REVISION',
        targetCompanyId: p.companyId,
        targetProjectId: p.id,
      }).allowed,
  );

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const lakhs = Number(deltaLakhs);
    if (!Number.isFinite(lakhs) || lakhs === 0) {
      setFormError('Enter a non-zero amendment value in Lakhs (positive or negative).');
      return;
    }
    setSubmitting(true);
    try {
      await api.proposeBudgetRevision({
        projectId,
        costHeadId: activeCostHeadId,
        deltaRupees: Math.round(lakhs * 100_000),
        justification,
      });
      await onRefresh();
      setShowProposalForm(false);
      setJustification('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit budget proposal.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (revisionId: string, decision: 'APPROVED' | 'REJECTED') => {
    setActionError(null);
    if (reviewNotes.trim().length < 4) {
      setActionError('Enter a review note (min 4 characters) for the audit trail.');
      return;
    }
    setActionBusy(true);
    try {
      await api.decideBudgetRevision(revisionId, decision, reviewNotes.trim());
      await onRefresh();
      setActiveReviewId(null);
      setReviewNotes('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to process decision.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* BOQ Cost Heads Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">BOQ Cost Head Ledger</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Budgets only change after authorised human approval of a formal budget revision.
            </p>
          </div>
          {canProposeRevision && (
            <button
              type="button"
              onClick={() => {
                setShowProposalForm((prev) => !prev);
                setFormError(null);
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {showProposalForm ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel Proposal</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Propose Budget Revision</span>
                </>
              )}
            </button>
          )}
        </div>

        {showProposalForm && canProposeRevision && (
          <form
            onSubmit={handleSubmitRevision}
            className="p-6 bg-slate-50 border-b border-slate-200 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              Propose BOQ Budget Amendment (Maker-Checker Approval Required)
            </h3>

            {formError && (
              <div
                role="alert"
                className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="rev-project" className="block text-xs font-medium text-slate-700 mb-1">
                  Project
                </label>
                <select
                  id="rev-project"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {workspace.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rev-head" className="block text-xs font-medium text-slate-700 mb-1">
                  BOQ Cost Head
                </label>
                <select
                  id="rev-head"
                  value={activeCostHeadId}
                  onChange={(e) => setCostHeadId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {projectHeads.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.costCode} — {ch.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rev-delta" className="block text-xs font-medium text-slate-700 mb-1">
                  Budget Delta (₹ Lakhs, e.g. 25 or -10)
                </label>
                <input
                  id="rev-delta"
                  type="number"
                  step="0.5"
                  required
                  value={deltaLakhs}
                  onChange={(e) => setDeltaLakhs(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="rev-reason" className="block text-xs font-medium text-slate-700 mb-1">
                  Commercial / Engineering Justification
                </label>
                <textarea
                  id="rev-reason"
                  rows={2}
                  required
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  placeholder="Describe municipal statutory revision, steel rate escalation, or BOQ quantity variation..."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowProposalForm(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
              >
                {submitting ? 'Submitting...' : 'Submit Budget Proposal'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                <th className="py-3 px-6">Cost Head</th>
                <th className="py-3 px-4 text-right">Original Budget</th>
                <th className="py-3 px-4 text-right">Approved Amendments</th>
                <th className="py-3 px-4 text-right">Revised Budget</th>
                <th className="py-3 px-4 text-right">Certified Spend</th>
                <th className="py-3 px-6 text-right">Available Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {utilizations.map(
                ({ costHead, certifiedGrossPaise, availablePaise, utilizationPercent, isOverBudget }) => {
                  const proj = workspace.projects.find((p) => p.id === costHead.projectId);
                  return (
                    <tr key={costHead.id} className="hover:bg-slate-50">
                      <td className="py-3.5 px-6">
                        <div className="font-medium text-slate-900">
                          {costHead.costCode} — {costHead.title}
                        </div>
                        <div className="text-xs text-slate-500 font-mono mt-0.5">
                          {proj?.code} · {utilizationPercent}% utilized
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatINRCompact(costHead.originalBudgetPaise)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {costHead.approvedAmendmentsPaise === 0
                          ? '—'
                          : `${costHead.approvedAmendmentsPaise > 0 ? '+' : ''}${formatINRCompact(
                              costHead.approvedAmendmentsPaise,
                            )}`}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatINRCompact(costHead.revisedBudgetPaise)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatINRCompact(certifiedGrossPaise)}
                      </td>
                      <td
                        className={`py-3.5 px-6 text-right font-mono tabular-nums font-medium ${
                          isOverBudget ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatINRCompact(availablePaise)}
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Budget Amendment Approval Queue */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Budget Revision Register</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Every budget increase or reallocation is traceable to a named proposer and separate
            approving authority.
          </p>
        </div>

        {actionError && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
          >
            {actionError}
          </div>
        )}

        <div className="divide-y divide-slate-200">
          {scopedRevisions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No budget amendments proposed for the selected project scope.
            </div>
          ) : (
            scopedRevisions.map((rev) => {
              const proj = workspace.projects.find((p) => p.id === rev.projectId);
              const head = workspace.costHeads.find((ch) => ch.id === rev.costHeadId);
              const approvalAuth = authorizeAction({
                user: workspace.currentUser,
                action: 'APPROVE_BUDGET_REVISION',
                targetCompanyId: rev.companyId,
                targetProjectId: rev.projectId,
                submittedByUserId: rev.submittedByUserId,
              });

              return (
                <div key={rev.id} className="p-6 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono font-semibold text-slate-900">
                          {rev.revisionNumber}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-medium text-slate-800">
                          {proj?.code} / {head?.costCode} — {head?.title}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-xs text-slate-500">
                          {rev.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm text-slate-600">{rev.justification}</p>
                      <p className="mt-2 text-xs text-slate-500">
                        Proposed by {rev.submittedByName} · {formatISTDateTime(rev.submittedAtIso)}
                        {rev.reviewedByName && (
                          <>
                            {' '}
                            · Reviewed by {rev.reviewedByName} ({rev.reviewNotes})
                          </>
                        )}
                      </p>
                    </div>

                    <div className="text-right shrink-0 space-y-2">
                      <div className="font-mono tabular-nums text-base font-semibold text-slate-900">
                        {rev.deltaPaise > 0 ? '+' : ''}
                        {formatINR(rev.deltaPaise)}
                      </div>
                      <div
                        className={`text-xs font-medium ${
                          rev.status === 'APPROVED'
                            ? 'text-emerald-700'
                            : rev.status === 'REJECTED'
                              ? 'text-red-700'
                              : 'text-amber-800'
                        }`}
                      >
                        {rev.status === 'PENDING_APPROVAL'
                          ? 'Pending Human Approval'
                          : rev.status === 'APPROVED'
                            ? 'Approved & Applied'
                            : 'Rejected'}
                      </div>
                      {rev.status === 'PENDING_APPROVAL' && (
                        <div>
                          {approvalAuth.allowed ? (
                            <button
                              type="button"
                              aria-label={`Review budget revision ${rev.revisionNumber}`}
                              onClick={() => {
                                setActiveReviewId(activeReviewId === rev.id ? null : rev.id);
                                setReviewNotes('');
                                setActionError(null);
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-md"
                            >
                              Review Revision
                            </button>
                          ) : (
                            <span className="text-xs text-slate-500">
                              {rev.submittedByUserId === workspace.currentUser.id
                                ? 'Maker-Checker: Peer Sign-Off Required'
                                : 'Awaiting Finance / Admin'}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {activeReviewId === rev.id && (
                    <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end gap-3">
                      <div className="flex-1">
                        <label
                          htmlFor={`brev-note-${rev.id}`}
                          className="block text-xs font-medium text-slate-700 mb-1"
                        >
                          Approval / Rejection Note for {rev.revisionNumber}
                        </label>
                        <input
                          id={`brev-note-${rev.id}`}
                          value={reviewNotes}
                          onChange={(e) => setReviewNotes(e.target.value)}
                          placeholder="e.g. Approved against revised Thane Municipal Fire NOC quote."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleDecision(rev.id, 'APPROVED')}
                          className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Approve Amendment</span>
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleDecision(rev.id, 'REJECTED')}
                          className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-300 hover:bg-red-50 disabled:opacity-50 rounded-md"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
