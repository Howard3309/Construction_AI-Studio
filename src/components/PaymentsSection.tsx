import React, { useMemo, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import {
  ALLOWED_GST_RATES,
  TDS_SECTION_META,
  calculateConstructionBillTax,
  formatINR,
  formatISTDateTime,
  rupeesToPaise,
} from '../domain/finance.ts';
import { authorizeAction } from '../domain/rbac.ts';
import type {
  GstRatePercent,
  PaymentStatus,
  TdsSection,
  WorkspacePayload,
} from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface PaymentsSectionProps {
  workspace: WorkspacePayload;
  selectedProjectId: string;
  onRefresh: () => Promise<void>;
}

const STATUS_FILTERS: Array<{ value: 'ALL' | PaymentStatus; label: string }> = [
  { value: 'ALL', label: 'All Bills' },
  { value: 'PENDING_APPROVAL', label: 'Pending Approval' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'PAID', label: 'Paid' },
  { value: 'REJECTED', label: 'Rejected' },
];

const STATUS_DISPLAY: Record<PaymentStatus, { label: string; className: string }> = {
  PENDING_APPROVAL: { label: 'Pending Approval', className: 'text-amber-800 font-medium' },
  APPROVED: { label: 'Approved (Awaiting UTR)', className: 'text-sky-800 font-medium' },
  PAID: { label: 'Paid', className: 'text-emerald-700 font-medium' },
  REJECTED: { label: 'Rejected', className: 'text-red-700 font-medium' },
};

export function PaymentsSection({
  workspace,
  selectedProjectId,
  onRefresh,
}: PaymentsSectionProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | PaymentStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showNewBill, setShowNewBill] = useState(false);

  // New RA Bill form state
  const defaultProjectId =
    selectedProjectId !== 'ALL' ? selectedProjectId : workspace.projects[0]?.id ?? '';
  const [projectId, setProjectId] = useState(defaultProjectId);
  const projectCostHeads = workspace.costHeads.filter((ch) => ch.projectId === projectId);
  const [costHeadId, setCostHeadId] = useState(projectCostHeads[0]?.id ?? '');
  const [vendorId, setVendorId] = useState(workspace.vendors[0]?.id ?? '');
  const [billNumber, setBillNumber] = useState('');
  const [workDescription, setWorkDescription] = useState('');
  const [taxableRupees, setTaxableRupees] = useState('1000000');
  const [gstRatePercent, setGstRatePercent] = useState<GstRatePercent>(18);
  const [tdsSection, setTdsSection] = useState<TdsSection>(
    workspace.vendors[0]?.defaultTdsSection ?? '194C_COMPANY',
  );
  const [retentionPercent, setRetentionPercent] = useState('5');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Inline approval / UTR workflow state
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [activeUtrId, setActiveUtrId] = useState<string | null>(null);
  const [utrValue, setUtrValue] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Keep costHeadId aligned when project changes
  const activeCostHeadId = projectCostHeads.some((ch) => ch.id === costHeadId)
    ? costHeadId
    : projectCostHeads[0]?.id ?? '';

  const selectedVendor = workspace.vendors.find((v) => v.id === vendorId);

  // Deterministic live preview using the exact same domain math enforced on the server
  const livePreview = useMemo(() => {
    const rupees = Number(taxableRupees);
    const retention = Number(retentionPercent);
    if (!selectedVendor || !Number.isFinite(rupees) || rupees <= 0 || !Number.isFinite(retention)) {
      return null;
    }
    try {
      return calculateConstructionBillTax({
        taxablePaise: rupeesToPaise(rupees),
        gstRatePercent,
        companyStateCode: workspace.company.stateCode,
        vendorStateCode: selectedVendor.stateCode,
        tdsSection,
        retentionPercent: retention,
      });
    } catch {
      return null;
    }
  }, [
    taxableRupees,
    gstRatePercent,
    tdsSection,
    retentionPercent,
    selectedVendor,
    workspace.company.stateCode,
  ]);

  const canSubmitAnyBill = workspace.projects.some(
    (p) =>
      authorizeAction({
        user: workspace.currentUser,
        action: 'SUBMIT_PAYMENT_REQUEST',
        targetCompanyId: p.companyId,
        targetProjectId: p.id,
      }).allowed,
  );

  const filteredBills = workspace.paymentRequests.filter((bill) => {
    if (selectedProjectId !== 'ALL' && bill.projectId !== selectedProjectId) return false;
    if (statusFilter !== 'ALL' && bill.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const vendor = workspace.vendors.find((v) => v.id === bill.vendorId);
      const match =
        bill.billNumber.toLowerCase().includes(q) ||
        bill.workDescription.toLowerCase().includes(q) ||
        (vendor?.name.toLowerCase().includes(q) ?? false);
      if (!match) return false;
    }
    return true;
  });

  const handleVendorChange = (nextVendorId: string) => {
    setVendorId(nextVendorId);
    const v = workspace.vendors.find((item) => item.id === nextVendorId);
    if (v) {
      setTdsSection(v.defaultTdsSection);
      setRetentionPercent(v.contractorType === 'PROFESSIONAL' ? '0' : '5');
    }
  };

  const handleSubmitBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!projectId || !activeCostHeadId || !vendorId) {
      setFormError('Select a valid project, BOQ cost head, and vendor.');
      return;
    }
    setSubmitting(true);
    try {
      await api.createPaymentRequest({
        projectId,
        costHeadId: activeCostHeadId,
        vendorId,
        billNumber,
        workDescription,
        taxableRupees: Number(taxableRupees),
        gstRatePercent,
        tdsSection,
        retentionPercent: Number(retentionPercent),
      });
      await onRefresh();
      setShowNewBill(false);
      setBillNumber('');
      setWorkDescription('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to submit RA bill.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDecision = async (paymentId: string, decision: 'APPROVED' | 'REJECTED') => {
    setActionError(null);
    if (reviewNotes.trim().length < 4) {
      setActionError('Enter a concise verification note (min 4 characters) for the audit log.');
      return;
    }
    setActionBusy(true);
    try {
      await api.decidePaymentRequest(paymentId, decision, reviewNotes.trim());
      await onRefresh();
      setActiveReviewId(null);
      setReviewNotes('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Decision failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleMarkPaid = async (paymentId: string) => {
    setActionError(null);
    if (utrValue.trim().length < 6) {
      setActionError('Enter a valid UTR / NEFT / RTGS reference number (min 6 characters).');
      return;
    }
    setActionBusy(true);
    try {
      await api.markPaymentPaid(paymentId, utrValue.trim());
      await onRefresh();
      setActiveUtrId(null);
      setUtrValue('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to record disbursement.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setStatusFilter(f.value)}
                className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                  statusFilter === f.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search RA bills by number, vendor, or work description"
            placeholder="Search bill no. or vendor..."
            className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-56 focus:outline-none focus:ring-2 focus:ring-amber-600"
          />
        </div>

        {canSubmitAnyBill && (
          <button
            type="button"
            onClick={() => {
              setShowNewBill((prev) => !prev);
              setFormError(null);
            }}
            className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            {showNewBill ? (
              <>
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cancel RA Bill</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Submit RA Bill</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Deterministic Indian Construction RA Bill Submission Panel */}
      {showNewBill && canSubmitAnyBill && (
        <section className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                New RA Bill / Vendor Payment Request
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                All GST (CGST/SGST vs. IGST), TDS (CBDT Circular 23/2017 base), and retention
                figures are deterministically verified by the server before saving.
              </p>
            </div>
            <span className="text-xs text-slate-500">
              Requires separate authorised human approval
            </span>
          </div>

          {formError && (
            <div
              role="alert"
              className="mt-4 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
            >
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmitBill} className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="bill-project" className="block text-xs font-medium text-slate-700 mb-1">
                  Project
                </label>
                <select
                  id="bill-project"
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
                <label htmlFor="bill-boq" className="block text-xs font-medium text-slate-700 mb-1">
                  BOQ Cost Head
                </label>
                <select
                  id="bill-boq"
                  value={activeCostHeadId}
                  onChange={(e) => setCostHeadId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {projectCostHeads.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.costCode} — {ch.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="bill-vendor" className="block text-xs font-medium text-slate-700 mb-1">
                  Contractor / Supplier (GSTIN Jurisdiction)
                </label>
                <select
                  id="bill-vendor"
                  value={vendorId}
                  onChange={(e) => handleVendorChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {workspace.vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · GSTIN {v.gstin} ({v.stateName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="bill-number" className="block text-xs font-medium text-slate-700 mb-1">
                  Invoice / RA Bill Number
                </label>
                <input
                  id="bill-number"
                  required
                  value={billNumber}
                  onChange={(e) => setBillNumber(e.target.value)}
                  placeholder="RA-THN-2026-015"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>

              <div>
                <label htmlFor="bill-taxable" className="block text-xs font-medium text-slate-700 mb-1">
                  Certified Taxable Value (₹ INR, Excl. GST)
                </label>
                <input
                  id="bill-taxable"
                  type="number"
                  step="1"
                  min="1"
                  required
                  value={taxableRupees}
                  onChange={(e) => setTaxableRupees(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="bill-gst" className="block text-xs font-medium text-slate-700 mb-1">
                  GST Rate Slab
                </label>
                <select
                  id="bill-gst"
                  value={gstRatePercent}
                  onChange={(e) => setGstRatePercent(Number(e.target.value) as GstRatePercent)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                >
                  {ALLOWED_GST_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}% GST
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="bill-tds" className="block text-xs font-medium text-slate-700 mb-1">
                  TDS Section (Income Tax Act)
                </label>
                <select
                  id="bill-tds"
                  value={tdsSection}
                  onChange={(e) => setTdsSection(e.target.value as TdsSection)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {(Object.keys(TDS_SECTION_META) as TdsSection[]).map((sec) => (
                    <option key={sec} value={sec}>
                      {TDS_SECTION_META[sec].label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="bill-retention"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Retention Money (%)
                </label>
                <input
                  id="bill-retention"
                  type="number"
                  min="0"
                  max="25"
                  step="0.5"
                  required
                  value={retentionPercent}
                  onChange={(e) => setRetentionPercent(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="bill-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Measured Work / Supply Description
                </label>
                <textarea
                  id="bill-desc"
                  rows={2}
                  required
                  value={workDescription}
                  onChange={(e) => setWorkDescription(e.target.value)}
                  placeholder="Tower A 14th slab RCC casting & shuttering per QS Measurement Book MB-419"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            {/* Deterministic Tax Breakdown Preview */}
            <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-md p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-xs font-semibold text-slate-700">
                  Deterministic Indian GST & TDS Calculation
                </h3>
                {livePreview && selectedVendor ? (
                  <dl className="mt-4 space-y-2.5 text-xs">
                    <div className="flex justify-between">
                      <dt className="text-slate-600">Place of Supply</dt>
                      <dd className="font-mono text-slate-900">
                        {livePreview.supplyType === 'INTRA_STATE'
                          ? `Intra-State (${workspace.company.stateCode} → ${selectedVendor.stateCode})`
                          : `Inter-State (${selectedVendor.stateCode} → ${workspace.company.stateCode})`}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="text-slate-600">Taxable Work Value</dt>
                      <dd className="font-mono tabular-nums text-slate-900">
                        {formatINR(livePreview.taxablePaise, { showDecimals: true })}
                      </dd>
                    </div>
                    {livePreview.supplyType === 'INTRA_STATE' ? (
                      <>
                        <div className="flex justify-between">
                          <dt className="text-slate-600">
                            CGST ({livePreview.gstRatePercent / 2}%)
                          </dt>
                          <dd className="font-mono tabular-nums text-slate-900">
                            {formatINR(livePreview.cgstPaise, { showDecimals: true })}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-slate-600">
                            SGST ({livePreview.gstRatePercent / 2}%)
                          </dt>
                          <dd className="font-mono tabular-nums text-slate-900">
                            {formatINR(livePreview.sgstPaise, { showDecimals: true })}
                          </dd>
                        </div>
                      </>
                    ) : (
                      <div className="flex justify-between">
                        <dt className="text-slate-600">IGST ({livePreview.gstRatePercent}%)</dt>
                        <dd className="font-mono tabular-nums text-slate-900">
                          {formatINR(livePreview.igstPaise, { showDecimals: true })}
                        </dd>
                      </div>
                    )}
                    <div className="flex justify-between pt-2 border-t border-slate-200 font-medium">
                      <dt className="text-slate-900">Gross Invoice Value</dt>
                      <dd className="font-mono tabular-nums text-slate-900">
                        {formatINR(livePreview.grossInvoicePaise, { showDecimals: true })}
                      </dd>
                    </div>
                    <div className="flex justify-between text-red-700">
                      <dt>Less: TDS ({livePreview.tdsRatePercent}% on Taxable)</dt>
                      <dd className="font-mono tabular-nums">
                        - {formatINR(livePreview.tdsPaise, { showDecimals: true })}
                      </dd>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <dt>Less: Retention ({livePreview.retentionPercent}%)</dt>
                      <dd className="font-mono tabular-nums">
                        - {formatINR(livePreview.retentionPaise, { showDecimals: true })}
                      </dd>
                    </div>
                    <div className="flex justify-between pt-3 border-t border-slate-300 text-sm font-semibold text-slate-900">
                      <dt>Net Bank Payable</dt>
                      <dd className="font-mono tabular-nums">
                        {formatINR(livePreview.netPayablePaise, { showDecimals: true })}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-4 text-xs text-slate-500">
                    Enter a valid taxable amount to compute GST, TDS, and retention breakdown.
                  </p>
                )}
              </div>

              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewBill(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !livePreview}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
                >
                  {submitting ? 'Submitting...' : 'Submit for Human Approval'}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {actionError && (
        <div
          role="alert"
          className="p-3.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {actionError}
        </div>
      )}

      {/* RA Bills & GST Ledger Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                <th className="py-3 px-4">Bill & Vendor</th>
                <th className="py-3 px-3 text-right">Taxable & GST</th>
                <th className="py-3 px-3 text-right">TDS & Retention</th>
                <th className="py-3 px-3 text-right">Net Payable</th>
                <th className="py-3 px-3">Governance Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-6 text-center text-sm text-slate-500">
                    No RA bills match the selected filters.
                  </td>
                </tr>
              ) : (
                filteredBills.map((bill) => {
                  const project = workspace.projects.find((p) => p.id === bill.projectId);
                  const vendor = workspace.vendors.find((v) => v.id === bill.vendorId);
                  const costHead = workspace.costHeads.find((ch) => ch.id === bill.costHeadId);
                  const approveDecision = authorizeAction({
                    user: workspace.currentUser,
                    action: 'APPROVE_PAYMENT_REQUEST',
                    targetCompanyId: bill.companyId,
                    targetProjectId: bill.projectId,
                    submittedByUserId: bill.submittedByUserId,
                  });
                  const canMarkPaid = authorizeAction({
                    user: workspace.currentUser,
                    action: 'MARK_PAYMENT_PAID',
                    targetCompanyId: bill.companyId,
                    targetProjectId: bill.projectId,
                    submittedByUserId: bill.submittedByUserId,
                  }).allowed;

                  const isMakerSelf = bill.submittedByUserId === workspace.currentUser.id;
                  const statusMeta = STATUS_DISPLAY[bill.status];

                  return (
                    <React.Fragment key={bill.id}>
                      <tr className="hover:bg-slate-50/80 align-top">
                        <td className="py-3.5 px-4 max-w-[270px]">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-900 text-xs sm:text-sm">
                              {bill.billNumber}
                            </span>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs text-slate-500">
                              {bill.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                            </span>
                          </div>
                          <div className="text-xs font-medium text-slate-700 mt-0.5 truncate">
                            {vendor?.name ?? bill.vendorId}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                            {bill.workDescription}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1 font-mono">
                            {project?.code} · {costHead?.costCode} · {formatISTDateTime(bill.submittedAtIso)}
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <div className="text-sm font-medium text-slate-900">
                            {formatINR(bill.taxablePaise)}
                          </div>
                          <div className="text-slate-600 mt-0.5">
                            + GST {formatINR(bill.totalGstPaise)} ({bill.gstRatePercent}%)
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {bill.supplyType === 'INTRA_STATE'
                              ? `C ${formatINR(bill.cgstPaise)} + S ${formatINR(bill.sgstPaise)}`
                              : `IGST ${formatINR(bill.igstPaise)}`}
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <div className="text-slate-800">
                            TDS {formatINR(bill.tdsPaise)} ({bill.tdsRatePercent}%)
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            Ret. {formatINR(bill.retentionPaise)} ({bill.retentionPercent}%)
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          <div>{formatINR(bill.netPayablePaise)}</div>
                          <div className="text-xs font-normal text-slate-500 mt-0.5">
                            Gross {formatINR(bill.grossInvoicePaise)}
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-xs max-w-[200px]">
                          <div className={statusMeta.className}>{statusMeta.label}</div>
                          <div className="text-slate-500 mt-0.5">
                            Maker: {bill.submittedByName}
                          </div>
                          {bill.reviewedByName && (
                            <div className="text-slate-500 mt-0.5">
                              Checker: {bill.reviewedByName}
                            </div>
                          )}
                          {bill.utrReference && (
                            <div className="text-slate-700 font-mono text-[11px] mt-0.5 break-all">
                              UTR: {bill.utrReference}
                            </div>
                          )}
                          {bill.reviewNotes && (
                            <div className="text-slate-500 mt-1 italic line-clamp-2">
                              "{bill.reviewNotes}"
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 text-right w-[148px]">
                          {bill.status === 'PENDING_APPROVAL' && (
                            <>
                              {approveDecision.allowed ? (
                                <button
                                  type="button"
                                  aria-label={`Review ${bill.billNumber}`}
                                  onClick={() => {
                                    setActiveReviewId(
                                      activeReviewId === bill.id ? null : bill.id,
                                    );
                                    setReviewNotes('');
                                    setActionError(null);
                                  }}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-md whitespace-nowrap"
                                >
                                  Review & Sign Off
                                </button>
                              ) : (
                                <span className="inline-block text-xs text-slate-500 leading-snug max-w-[140px]">
                                  {isMakerSelf &&
                                  (workspace.currentUser.role === 'COMPANY_ADMIN' ||
                                    workspace.currentUser.role === 'FINANCE_CONTROLLER')
                                    ? 'Maker-Checker: Peer Sign-Off Required'
                                    : 'Awaiting Finance / Admin'}
                                </span>
                              )}
                            </>
                          )}

                          {bill.status === 'APPROVED' && canMarkPaid && (
                            <button
                              type="button"
                              aria-label={`Record UTR disbursement for ${bill.billNumber}`}
                              onClick={() => {
                                setActiveUtrId(activeUtrId === bill.id ? null : bill.id);
                                setUtrValue('');
                                setActionError(null);
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                            >
                              Record UTR
                            </button>
                          )}

                          {bill.status === 'PAID' && (
                            <span className="text-xs text-slate-400">Settled</span>
                          )}
                        </td>
                      </tr>

                      {/* Inline Human Approval Row */}
                      {activeReviewId === bill.id && (
                        <tr className="bg-amber-50/40">
                          <td colSpan={6} className="px-4 py-4">
                            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                              <div className="flex-1">
                                <label
                                  htmlFor={`review-note-${bill.id}`}
                                  className="block text-xs font-medium text-slate-700 mb-1"
                                >
                                  Human Verification & Audit Note for {bill.billNumber}
                                </label>
                                <input
                                  id={`review-note-${bill.id}`}
                                  value={reviewNotes}
                                  onChange={(e) => setReviewNotes(e.target.value)}
                                  placeholder="e.g. Verified measurement sheet, GSTIN, and Sec 194C TDS."
                                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                                />
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleDecision(bill.id, 'APPROVED')}
                                  className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md inline-flex items-center gap-1"
                                >
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Approve Payment</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleDecision(bill.id, 'REJECTED')}
                                  className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-300 hover:bg-red-50 disabled:opacity-50 rounded-md"
                                >
                                  Reject
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setActiveReviewId(null)}
                                  className="px-3 py-2 text-xs text-slate-600 hover:text-slate-900"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}

                      {/* Inline Bank UTR Disbursement Row */}
                      {activeUtrId === bill.id && (
                        <tr className="bg-emerald-50/40">
                          <td colSpan={6} className="px-4 py-4">
                            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                              <div className="flex-1">
                                <label
                                  htmlFor={`utr-input-${bill.id}`}
                                  className="block text-xs font-medium text-slate-700 mb-1"
                                >
                                  NEFT / RTGS Bank UTR Reference for {bill.billNumber} (Net{' '}
                                  {formatINR(bill.netPayablePaise)})
                                </label>
                                <input
                                  id={`utr-input-${bill.id}`}
                                  value={utrValue}
                                  onChange={(e) => setUtrValue(e.target.value)}
                                  placeholder="e.g. HDFCR52026121490812"
                                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                />
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleMarkPaid(bill.id)}
                                  className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md"
                                >
                                  Confirm Paid
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setActiveUtrId(null)}
                                  className="px-3 py-2 text-xs text-slate-600 hover:text-slate-900"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
