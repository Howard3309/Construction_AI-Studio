import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Plus,
  ShieldCheck,
  Star,
  X,
} from 'lucide-react';
import {
  TDS_SECTION_META,
  formatINR,
  formatINRCompact,
  formatISTDateTime,
  getTodayISTDateString,
} from '../domain/finance.ts';
import { authorizeAction, hasCompanyWideProjectScope } from '../domain/rbac.ts';
import {
  COMPLIANCE_CATEGORY_LABELS,
  VENDOR_ROLE_LABELS,
  VENDOR_TIER_META,
  calculateEvaluationComposite,
  calculateVendorRatingSummary,
  evaluateComplianceItem,
  summarizeComplianceItems,
} from '../domain/vendors.ts';
import type {
  ComplianceCategory,
  ComplianceUrgency,
  ContractorType,
  GstinVerificationResult,
  TdsSection,
  VendorRoleType,
  WorkspacePayload,
} from '../domain/types.ts';
import { api } from '../lib/api.ts';
import { GstFilingAndHsnPanel } from './GstFilingAndHsnPanel.tsx';
import { VendorGstinVerifierPanel } from './VendorGstinVerifierPanel.tsx';

interface VendorsSectionProps {
  workspace: WorkspacePayload;
  selectedProjectId: string;
  onRefresh: () => Promise<void>;
}

type VendorSubView = 'DIRECTORY' | 'COMPLIANCE' | 'GSTIN_VERIFIER';

const ROLE_FILTERS: Array<{ value: 'ALL' | VendorRoleType; label: string }> = [
  { value: 'ALL', label: 'All Vendors' },
  { value: 'CONTRACTOR', label: 'Contractors' },
  { value: 'MATERIAL_SUPPLIER', label: 'Suppliers' },
  { value: 'CONSULTANT', label: 'Consultants' },
];

const URGENCY_FILTERS: Array<{ value: 'ALL' | ComplianceUrgency; label: string }> = [
  { value: 'ALL', label: 'All Trackers' },
  { value: 'OVERDUE', label: 'Overdue' },
  { value: 'DUE_SOON', label: 'Due Soon (≤15d)' },
  { value: 'UPCOMING', label: 'Upcoming' },
  { value: 'COMPLIANT', label: 'Compliant' },
];

const URGENCY_SORT_ORDER: Record<ComplianceUrgency, number> = {
  OVERDUE: 0,
  DUE_SOON: 1,
  UPCOMING: 2,
  COMPLIANT: 3,
};

const URGENCY_CLASS: Record<ComplianceUrgency, string> = {
  OVERDUE: 'text-red-700 font-semibold',
  DUE_SOON: 'text-amber-800 font-semibold',
  UPCOMING: 'text-slate-700 font-medium',
  COMPLIANT: 'text-emerald-700 font-medium',
};

const SCORE_OPTIONS = [5, 4, 3, 2, 1] as const;

export function VendorsSection({
  workspace,
  selectedProjectId,
  onRefresh,
}: VendorsSectionProps) {
  const [subView, setSubView] = useState<VendorSubView>('DIRECTORY');
  const [roleFilter, setRoleFilter] = useState<'ALL' | VendorRoleType>('ALL');
  const [urgencyFilter, setUrgencyFilter] = useState<'ALL' | ComplianceUrgency>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Form visibility toggles
  const [showOnboardForm, setShowOnboardForm] = useState(false);
  const [showComplianceForm, setShowComplianceForm] = useState(false);

  // Onboard vendor form state
  const [vendorName, setVendorName] = useState('');
  const [vendorRole, setVendorRole] = useState<VendorRoleType>('CONTRACTOR');
  const [tradeCategory, setTradeCategory] = useState('');
  const [gstinInput, setGstinInput] = useState('');
  const [gstinCheck, setGstinCheck] = useState<GstinVerificationResult | null>(null);
  const [checkingGstin, setCheckingGstin] = useState(false);
  const [lastVerifiedGstin, setLastVerifiedGstin] = useState<string | undefined>(undefined);
  const [contractorType, setContractorType] = useState<ContractorType>('COMPANY_FIRM');
  const [defaultTdsSection, setDefaultTdsSection] = useState<TdsSection>('194C_COMPANY');
  const [contactPerson, setContactPerson] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [msmeRegistered, setMsmeRegistered] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);
  const [onboardBusy, setOnboardBusy] = useState(false);

  // Inline vendor rating & history state
  const [activeRatingVendorId, setActiveRatingVendorId] = useState<string | null>(null);
  const [ratingProjectId, setRatingProjectId] = useState(
    selectedProjectId !== 'ALL' ? selectedProjectId : workspace.projects[0]?.id ?? '',
  );
  const [qualityScore, setQualityScore] = useState(5);
  const [timelinessScore, setTimelinessScore] = useState(4);
  const [safetyScore, setSafetyScore] = useState(5);
  const [documentationScore, setDocumentationScore] = useState(4);
  const [ratingRemarks, setRatingRemarks] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);

  // Compliance creation form state
  const [cmpVendorId, setCmpVendorId] = useState(workspace.vendors[0]?.id ?? '');
  const [cmpCategory, setCmpCategory] = useState<ComplianceCategory>('GSTR_1_FILING');
  const [cmpTitle, setCmpTitle] = useState('');
  const [cmpDueDate, setCmpDueDate] = useState(getTodayISTDateString());
  const [cmpNotes, setCmpNotes] = useState('');
  const [cmpError, setCmpError] = useState<string | null>(null);
  const [cmpBusy, setCmpBusy] = useState(false);

  // Inline compliance filing resolution state
  const [activeResolveItemId, setActiveResolveItemId] = useState<string | null>(null);
  const [resolveRef, setResolveRef] = useState('');
  const [resolveNextDueDate, setResolveNextDueDate] = useState('');
  const [resolveNotes, setResolveNotes] = useState('');

  // Shared inline feedback banner
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const todayIst = getTodayISTDateString();

  const canManageVendors = authorizeAction({
    user: workspace.currentUser,
    action: 'MANAGE_VENDORS',
    targetCompanyId: workspace.company.id,
  }).allowed;

  const canRateVendors = authorizeAction({
    user: workspace.currentUser,
    action: 'RATE_VENDORS',
    targetCompanyId: workspace.company.id,
  }).allowed;

  // Deterministic portfolio metrics for the KPI strip
  const complianceSummary = useMemo(
    () => summarizeComplianceItems(workspace.vendorComplianceItems, todayIst),
    [workspace.vendorComplianceItems, todayIst],
  );

  const vendorMetricsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        rating: ReturnType<typeof calculateVendorRatingSummary>;
        evaluations: WorkspacePayload['vendorEvaluations'];
        compliance: ReturnType<typeof summarizeComplianceItems>;
        certifiedSpendPaise: number;
        billCount: number;
      }
    >();

    for (const vendor of workspace.vendors) {
      const evals = workspace.vendorEvaluations.filter((ev) => ev.vendorId === vendor.id);
      const cmpItems = workspace.vendorComplianceItems.filter((c) => c.vendorId === vendor.id);
      const scopedBills = workspace.paymentRequests.filter(
        (b) =>
          b.vendorId === vendor.id &&
          (selectedProjectId === 'ALL' || b.projectId === selectedProjectId),
      );
      const certifiedSpendPaise = scopedBills
        .filter((b) => b.status === 'APPROVED' || b.status === 'PAID')
        .reduce((sum, b) => sum + b.grossInvoicePaise, 0);

      map.set(vendor.id, {
        rating: calculateVendorRatingSummary(evals),
        evaluations: evals,
        compliance: summarizeComplianceItems(cmpItems, todayIst),
        certifiedSpendPaise,
        billCount: scopedBills.length,
      });
    }
    return map;
  }, [
    workspace.vendors,
    workspace.vendorEvaluations,
    workspace.vendorComplianceItems,
    workspace.paymentRequests,
    selectedProjectId,
    todayIst,
  ]);

  const portfolioAvgRating = useMemo(() => {
    const rated = workspace.vendors
      .map((v) => vendorMetricsMap.get(v.id)?.rating.overallScore)
      .filter((s): s is number => s !== null && s !== undefined);
    if (rated.length === 0) return null;
    const sum = rated.reduce((acc, val) => acc + val, 0);
    return Number((sum / rated.length).toFixed(2));
  }, [workspace.vendors, vendorMetricsMap]);

  const verifiedGstinCount = workspace.vendors.filter(
    (v) => v.gstinVerificationStatus === 'VERIFIED_CHECKSUM',
  ).length;
  const contractorCount = workspace.vendors.filter((v) => v.vendorRole === 'CONTRACTOR').length;
  const supplierCount = workspace.vendors.filter(
    (v) => v.vendorRole === 'MATERIAL_SUPPLIER',
  ).length;
  const consultantCount = workspace.vendors.filter((v) => v.vendorRole === 'CONSULTANT').length;

  const filteredVendors = workspace.vendors.filter((v) => {
    if (roleFilter !== 'ALL' && v.vendorRole !== roleFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        v.name.toLowerCase().includes(q) ||
        v.tradeCategory.toLowerCase().includes(q) ||
        v.gstin.toLowerCase().includes(q) ||
        v.contactPerson.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const evaluatedComplianceList = useMemo(() => {
    return workspace.vendorComplianceItems
      .map((item) => evaluateComplianceItem(item, todayIst))
      .filter((ev) => {
        if (urgencyFilter !== 'ALL' && ev.urgency !== urgencyFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const vendor = workspace.vendors.find((v) => v.id === ev.item.vendorId);
          return (
            ev.item.title.toLowerCase().includes(q) ||
            COMPLIANCE_CATEGORY_LABELS[ev.item.category].toLowerCase().includes(q) ||
            (vendor?.name.toLowerCase().includes(q) ?? false) ||
            (ev.item.referenceNumber?.toLowerCase().includes(q) ?? false)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const orderDiff = URGENCY_SORT_ORDER[a.urgency] - URGENCY_SORT_ORDER[b.urgency];
        if (orderDiff !== 0) return orderDiff;
        return a.item.dueDate.localeCompare(b.item.dueDate);
      });
  }, [workspace.vendorComplianceItems, workspace.vendors, urgencyFilter, searchQuery, todayIst]);

  const previewComposite = useMemo(
    () =>
      calculateEvaluationComposite({
        qualityScore,
        timelinessScore,
        safetyScore,
        documentationScore,
      }),
    [qualityScore, timelinessScore, safetyScore, documentationScore],
  );

  // Handlers
  const handleVerifyOnboardingGstin = async () => {
    setOnboardError(null);
    const cleaned = gstinInput.trim().toUpperCase();
    if (!cleaned) {
      setOnboardError('Enter a 15-character GSTIN first.');
      return;
    }
    setCheckingGstin(true);
    try {
      const res = await api.verifyGstin({ gstin: cleaned });
      setGstinCheck(res.verification);
      if (res.verification.valid) {
        const liveTp =
          res.verification.liveLookup?.status === 'LIVE_VERIFIED'
            ? res.verification.liveLookup.taxpayer
            : undefined;
        if (liveTp && !vendorName.trim()) {
          setVendorName(liveTp.tradeName || liveTp.legalName);
        }
        setContractorType(res.verification.recommendedContractorType);
        if (vendorRole === 'MATERIAL_SUPPLIER') {
          setDefaultTdsSection('NONE');
        } else if (vendorRole === 'CONSULTANT') {
          setDefaultTdsSection('194J_PROFESSIONAL');
        } else {
          setDefaultTdsSection(res.verification.recommendedTdsSection);
        }
      }
    } catch (err) {
      setOnboardError(err instanceof Error ? err.message : 'Unable to verify GSTIN.');
    } finally {
      setCheckingGstin(false);
    }
  };

  const handleOnboardVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setOnboardError(null);
    setActionSuccess(null);
    setOnboardBusy(true);
    try {
      const res = await api.createVendor({
        name: vendorName,
        vendorRole,
        tradeCategory,
        gstin: gstinInput.trim().toUpperCase(),
        contractorType,
        defaultTdsSection,
        contactPerson,
        contactPhone,
        contactEmail,
        msmeRegistered,
      });
      await onRefresh();
      setShowOnboardForm(false);
      setVendorName('');
      setTradeCategory('');
      setGstinInput('');
      setGstinCheck(null);
      setContactPerson('');
      setContactPhone('');
      setContactEmail('');
      setMsmeRegistered(false);
      setActionSuccess(
        `Onboarded ${res.vendor.name} with verified GSTIN ${res.vendor.gstin} (${res.vendor.stateName}).`,
      );
    } catch (err) {
      setOnboardError(err instanceof Error ? err.message : 'Unable to onboard vendor.');
    } finally {
      setOnboardBusy(false);
    }
  };

  const handleVerifyExistingVendor = async (vendorId: string) => {
    setActionError(null);
    setActionSuccess(null);
    setRowBusyId(vendorId);
    try {
      const res = await api.verifyGstin({ vendorId });
      await onRefresh();
      const live = res.verification.liveLookup;
      const liveSuffix =
        live?.status === 'LIVE_VERIFIED' && live.taxpayer
          ? ` Live GSTN status: ${live.taxpayer.registrationStatusRaw} (${live.taxpayer.legalName}).`
          : live?.status === 'SANDBOX_SAMPLE'
            ? ' Appyflow API key is in free sandbox mode (returned sample record ignored); add paid Appyflow credits for live taxpayer verification.'
            : live?.status === 'NOT_CONFIGURED'
              ? ' Live GSTN API gateway is in standby until server credentials are configured.'
              : '';
      setActionSuccess(
        res.verification.valid
          ? `Verified GSTIN ${res.verification.gstin} (${res.verification.stateName}, ${res.verification.entityTypeLabel}, Mod-36 checksum passed).${liveSuffix}`
          : `Flagged GSTIN mismatch for ${res.verification.gstin}: ${res.verification.issues.join(' ')}`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to verify vendor GSTIN.');
    } finally {
      setRowBusyId(null);
    }
  };

  const handleSubmitRating = async (e: React.FormEvent, vendorId: string) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    if (ratingRemarks.trim().length < 6) {
      setActionError('Enter brief evaluation remarks (minimum 6 characters).');
      return;
    }
    setRatingBusy(true);
    try {
      const res = await api.addVendorEvaluation(vendorId, {
        projectId: ratingProjectId || undefined,
        qualityScore,
        timelinessScore,
        safetyScore,
        documentationScore,
        remarks: ratingRemarks.trim(),
      });
      await onRefresh();
      setActiveRatingVendorId(null);
      setRatingRemarks('');
      setActionSuccess(
        `Recorded vendor rating (${res.evaluation.compositeScore.toFixed(2)} / 5.00) in audit log.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to record rating.');
    } finally {
      setRatingBusy(false);
    }
  };

  const handleCreateCompliance = async (e: React.FormEvent) => {
    e.preventDefault();
    setCmpError(null);
    setActionSuccess(null);
    const targetVendorId = cmpVendorId || workspace.vendors[0]?.id;
    if (!targetVendorId) {
      setCmpError('Select a vendor first.');
      return;
    }
    setCmpBusy(true);
    try {
      const res = await api.addVendorCompliance(targetVendorId, {
        category: cmpCategory,
        title: cmpTitle,
        dueDate: cmpDueDate,
        notes: cmpNotes || undefined,
      });
      await onRefresh();
      setShowComplianceForm(false);
      setCmpTitle('');
      setCmpNotes('');
      setActionSuccess(`Added compliance tracker "${res.complianceItem.title}" (Due ${res.complianceItem.dueDate} IST).`);
    } catch (err) {
      setCmpError(err instanceof Error ? err.message : 'Unable to add compliance tracker.');
    } finally {
      setCmpBusy(false);
    }
  };

  const handleMarkCompliant = async (vendorId: string, itemId: string) => {
    setActionError(null);
    setActionSuccess(null);
    if (resolveRef.trim().length < 4) {
      setActionError('Enter a filing ARN, challan TRRN, or policy reference number (min 4 characters).');
      return;
    }
    setRowBusyId(itemId);
    try {
      await api.updateVendorComplianceStatus(vendorId, itemId, {
        status: 'COMPLIANT',
        referenceNumber: resolveRef.trim(),
        dueDate: resolveNextDueDate || undefined,
        notes: resolveNotes.trim() || undefined,
      });
      await onRefresh();
      setActiveResolveItemId(null);
      setResolveRef('');
      setResolveNextDueDate('');
      setResolveNotes('');
      setActionSuccess('Compliance record marked Compliant and logged in IST audit trail.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update compliance item.');
    } finally {
      setRowBusyId(null);
    }
  };

  const handleReopenCompliance = async (vendorId: string, itemId: string) => {
    setActionError(null);
    setActionSuccess(null);
    setRowBusyId(itemId);
    try {
      await api.updateVendorComplianceStatus(vendorId, itemId, { status: 'PENDING' });
      await onRefresh();
      setActionSuccess('Compliance item re-opened for follow-up.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to re-open compliance item.');
    } finally {
      setRowBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Executive 4-Column Vendor & Compliance KPI Strip */}
      <section aria-label="Vendor governance summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Empaneled Suppliers &amp; Contractors</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {workspace.vendors.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {contractorCount} {contractorCount === 1 ? 'contractor' : 'contractors'} ·{' '}
            {supplierCount} {supplierCount === 1 ? 'supplier' : 'suppliers'} · {consultantCount}{' '}
            {consultantCount === 1 ? 'consultant' : 'consultants'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">GSTIN Checksum Verified</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {verifiedGstinCount} / {workspace.vendors.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {workspace.vendors.length - verifiedGstinCount === 0
              ? 'All registered GSTINs verified'
              : `${workspace.vendors.length - verifiedGstinCount} pending Mod-36 verification`}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Average Vendor Rating</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {portfolioAvgRating !== null ? `${portfolioAvgRating.toFixed(2)} / 5.0` : 'Unrated'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {workspace.vendorEvaluations.length} weighted site{' '}
            {workspace.vendorEvaluations.length === 1 ? 'evaluation' : 'evaluations'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Compliance Due Alerts (IST)</p>
          <p
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              complianceSummary.overdueCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {complianceSummary.overdueCount} Overdue
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {complianceSummary.dueSoonCount} due within 15d · {complianceSummary.compliantCount} compliant
          </p>
        </div>
      </section>

      {/* Sub-View Tabs + Primary Action */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Supplier and contractor modules"
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'DIRECTORY'}
            onClick={() => {
              setSubView('DIRECTORY');
              setActionError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              subView === 'DIRECTORY'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Vendor Directory &amp; Ratings ({workspace.vendors.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'COMPLIANCE'}
            onClick={() => {
              setSubView('COMPLIANCE');
              setActionError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              subView === 'COMPLIANCE'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Compliance Due Dates ({complianceSummary.overdueCount + complianceSummary.dueSoonCount} Due)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'GSTIN_VERIFIER'}
            onClick={() => {
              setSubView('GSTIN_VERIFIER');
              setActionError(null);
            }}
            className={`px-3.5 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
              subView === 'GSTIN_VERIFIER'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            GSTIN Verifier
          </button>
        </div>

        <div className="flex items-center gap-2">
          {canManageVendors && subView === 'COMPLIANCE' && (
            <button
              type="button"
              onClick={() => {
                setShowComplianceForm((prev) => !prev);
                setCmpError(null);
                if (!cmpVendorId && workspace.vendors[0]) {
                  setCmpVendorId(workspace.vendors[0].id);
                }
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {showComplianceForm ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel Tracker</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Compliance Tracker</span>
                </>
              )}
            </button>
          )}

          {canManageVendors && subView !== 'COMPLIANCE' && (
            <button
              type="button"
              onClick={() => {
                setSubView('DIRECTORY');
                setShowOnboardForm((prev) => !prev);
                setOnboardError(null);
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {showOnboardForm ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cancel Onboarding</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Onboard Vendor</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Feedback Alerts */}
      {actionError && (
        <div
          role="alert"
          className="p-3.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div
          role="status"
          className="p-3.5 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-3"
        >
          <span>{actionSuccess}</span>
          <button
            type="button"
            aria-label="Dismiss status message"
            onClick={() => setActionSuccess(null)}
            className="text-emerald-700 hover:text-emerald-950"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* ==================== VIEW 1: VENDOR DIRECTORY & RATINGS ==================== */}
      {subView === 'DIRECTORY' && (
        <div className="space-y-5">
          {/* Onboard Supplier / Contractor Panel */}
          {showOnboardForm && canManageVendors && (
            <section className="bg-white border border-slate-200 rounded-lg p-6">
              <div className="pb-4 border-b border-slate-200 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Onboard Supplier, Works Contractor or Consultant
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Server verifies Indian GSTIN format, GSTN State/UT code, embedded PAN, and
                    Mod-36 check digit before onboarding into {workspace.company.name}.
                  </p>
                </div>
                <span className="text-xs text-slate-500">Marked Live upon onboarding</span>
              </div>

              {onboardError && (
                <div
                  role="alert"
                  className="mt-4 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {onboardError}
                </div>
              )}

              <form onSubmit={handleOnboardVendor} className="mt-5 space-y-5">
                {/* GSTIN Live Pre-Check Row */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3">
                  <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                    <div className="flex-1">
                      <label
                        htmlFor="onboard-gstin"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        15-Character Indian GSTIN (Required)
                      </label>
                      <input
                        id="onboard-gstin"
                        required
                        maxLength={15}
                        value={gstinInput}
                        onChange={(e) => {
                          setGstinInput(e.target.value.toUpperCase());
                          setGstinCheck(null);
                        }}
                        placeholder="e.g. 27AACCM4521E1Z?"
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono uppercase tracking-wide"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={checkingGstin}
                      onClick={handleVerifyOnboardingGstin}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md inline-flex items-center justify-center gap-1.5 whitespace-nowrap h-[38px]"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{checkingGstin ? 'Checking...' : 'Verify GSTIN'}</span>
                    </button>
                  </div>

                  {gstinCheck && (
                    <div
                      className={`p-3 rounded border text-xs ${
                        gstinCheck.valid
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {gstinCheck.valid ? (
                        <div className="space-y-1">
                          <div className="font-semibold flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                            <span>
                              Mod-36 Checksum Verified · {gstinCheck.stateName} ({gstinCheck.stateCode}) · PAN{' '}
                              <span className="font-mono">{gstinCheck.pan}</span>
                            </span>
                          </div>
                          <div className="text-emerald-800">
                            Constitution: {gstinCheck.entityTypeLabel} · Supply Mode:{' '}
                            {gstinCheck.supplyTypeRelativeToCompany === 'INTRA_STATE'
                              ? 'Intra-State (CGST + SGST)'
                              : 'Inter-State (IGST)'}{' '}
                            · Recommended TDS: {TDS_SECTION_META[gstinCheck.recommendedTdsSection].label}
                          </div>
                          {gstinCheck.liveLookup?.status === 'LIVE_VERIFIED' &&
                            gstinCheck.liveLookup.taxpayer && (
                              <div className="pt-1.5 mt-1.5 border-t border-emerald-200/80 text-emerald-950 space-y-0.5">
                                <div>
                                  <span className="font-semibold">Live GST Record:</span>{' '}
                                  {gstinCheck.liveLookup.taxpayer.tradeName} (
                                  {gstinCheck.liveLookup.taxpayer.legalName}) · Status:{' '}
                                  <span className="font-semibold">
                                    {gstinCheck.liveLookup.taxpayer.registrationStatusRaw}
                                  </span>
                                </div>
                                {gstinCheck.liveLookup.taxpayer.principalAddress && (
                                  <div className="text-[11px] text-emerald-900">
                                    Address: {gstinCheck.liveLookup.taxpayer.principalAddress}
                                  </div>
                                )}
                              </div>
                            )}
                          {gstinCheck.liveLookup?.status === 'SANDBOX_SAMPLE' && (
                            <div className="pt-1.5 mt-1.5 border-t border-amber-300 bg-amber-50/90 -mx-1 px-2.5 py-2 rounded text-amber-950 space-y-1">
                              <div className="font-semibold flex items-center gap-1.5">
                                <AlertTriangle
                                  className="w-3.5 h-3.5 text-amber-700 shrink-0"
                                  aria-hidden="true"
                                />
                                <span>
                                  Live GST Lookup Unavailable — Appyflow Free Sandbox Key Detected
                                </span>
                              </div>
                              <div className="text-[11px] text-amber-900">
                                {gstinCheck.liveLookup.message}
                              </div>
                              {gstinCheck.liveLookup.providerMessage && (
                                <div className="text-[11px] text-slate-700">
                                  <span className="font-medium text-slate-900">
                                    Appyflow Notice:{' '}
                                  </span>
                                  {gstinCheck.liveLookup.providerMessage}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="font-semibold flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-red-700" aria-hidden="true" />
                            <span>GSTIN Verification Failed</span>
                          </div>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {gstinCheck.issues.map((issue) => (
                              <li key={issue}>{issue}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="sm:col-span-2 lg:col-span-2">
                    <label
                      htmlFor="onboard-name"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Legal Company / Firm Name
                    </label>
                    <input
                      id="onboard-name"
                      required
                      value={vendorName}
                      onChange={(e) => setVendorName(e.target.value)}
                      placeholder="e.g. Maharashtra ReadyMix Concrete Pvt. Ltd."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-role"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Vendor Classification
                    </label>
                    <select
                      id="onboard-role"
                      value={vendorRole}
                      onChange={(e) => {
                        const next = e.target.value as VendorRoleType;
                        setVendorRole(next);
                        if (next === 'MATERIAL_SUPPLIER') setDefaultTdsSection('NONE');
                        else if (next === 'CONSULTANT') setDefaultTdsSection('194J_PROFESSIONAL');
                        else setDefaultTdsSection('194C_COMPANY');
                      }}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    >
                      <option value="CONTRACTOR">Works Contractor</option>
                      <option value="MATERIAL_SUPPLIER">Material Supplier</option>
                      <option value="CONSULTANT">Technical Consultant</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-trade"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Trade / Supply Package
                    </label>
                    <input
                      id="onboard-trade"
                      required
                      value={tradeCategory}
                      onChange={(e) => setTradeCategory(e.target.value)}
                      placeholder="e.g. M40 Ready-Mix Concrete & Pumping"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-constitution"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Taxpayer Constitution
                    </label>
                    <select
                      id="onboard-constitution"
                      value={contractorType}
                      onChange={(e) => setContractorType(e.target.value as ContractorType)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    >
                      <option value="COMPANY_FIRM">Company / Partnership / LLP</option>
                      <option value="INDIVIDUAL_HUF">Individual / HUF Proprietor</option>
                      <option value="PROFESSIONAL">Professional / Consultancy</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-tds"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Default Income Tax TDS Section
                    </label>
                    <select
                      id="onboard-tds"
                      value={defaultTdsSection}
                      onChange={(e) => setDefaultTdsSection(e.target.value as TdsSection)}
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
                      htmlFor="onboard-contact-name"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Primary Contact Person
                    </label>
                    <input
                      id="onboard-contact-name"
                      required
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      placeholder="e.g. Sanjay Joshi"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-contact-phone"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Mobile / Desk Phone
                    </label>
                    <input
                      id="onboard-contact-phone"
                      required
                      value={contactPhone}
                      onChange={(e) => setContactPhone(e.target.value)}
                      placeholder="+91 98200 11223"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="onboard-contact-email"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Accounts / Dispatch Email
                    </label>
                    <input
                      id="onboard-contact-email"
                      type="email"
                      required
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="billing@supplier.in"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-200">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={msmeRegistered}
                      onChange={(e) => setMsmeRegistered(e.target.checked)}
                      className="rounded border-slate-300 text-amber-700 focus:ring-amber-600"
                    />
                    <span>Registered Micro/Small MSME (track 45-day Sec 43B(h) settlement)</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowOnboardForm(false)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={onboardBusy}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
                    >
                      {onboardBusy ? 'Onboarding...' : 'Confirm & Onboard Vendor'}
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {/* Directory Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto">
              {ROLE_FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setRoleFilter(f.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    roleFilter === f.value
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
              aria-label="Search suppliers and contractors by name, trade, or GSTIN"
              placeholder="Search vendor, trade, or GSTIN..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-60 focus:outline-none focus:ring-2 focus:ring-amber-600"
            />
          </div>

          {/* Vendor Directory Table */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-3 px-4">Supplier / Contractor</th>
                    <th className="py-3 px-3">GSTIN &amp; Verification</th>
                    <th className="py-3 px-3 text-right">Rating Score</th>
                    <th className="py-3 px-3 text-right">Certified Spend</th>
                    <th className="py-3 px-3">Compliance Health</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredVendors.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-6 text-center text-sm text-slate-500">
                        No suppliers or contractors match your current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredVendors.map((vendor) => {
                      const metrics = vendorMetricsMap.get(vendor.id)!;
                      const tierMeta = VENDOR_TIER_META[metrics.rating.tier];
                      const isIntraState = vendor.stateCode === workspace.company.stateCode;
                      const isExpanded = activeRatingVendorId === vendor.id;

                      return (
                        <React.Fragment key={vendor.id}>
                          <tr className="hover:bg-slate-50/80 align-top">
                            <td className="py-3.5 px-4 max-w-[260px]">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-900 text-xs sm:text-sm truncate">
                                  {vendor.name}
                                </span>
                                <span className="text-xs text-slate-400">·</span>
                                <span className="text-xs text-slate-500 shrink-0">
                                  {vendor.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                                </span>
                              </div>
                              <div className="text-xs text-slate-600 mt-0.5">
                                {VENDOR_ROLE_LABELS[vendor.vendorRole]} · {vendor.tradeCategory}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-1">
                                {vendor.contactPerson} · <span className="font-mono">{vendor.contactPhone}</span>
                              </div>
                              {vendor.msmeRegistered && (
                                <div className="text-[11px] text-amber-800 font-medium mt-0.5">
                                  MSME Udyam (45-Day Sec 43B(h))
                                </div>
                              )}
                            </td>

                            <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                              <div className="font-mono font-semibold text-slate-900">
                                {vendor.gstin}
                              </div>
                              <div className="text-slate-600 mt-0.5">
                                {vendor.stateName} ({vendor.stateCode}) ·{' '}
                                {isIntraState ? 'CGST+SGST' : 'IGST'}
                              </div>
                              <div className="mt-1">
                                {vendor.gstinVerificationStatus === 'VERIFIED_CHECKSUM' ? (
                                  <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Checksum Verified</span>
                                  </span>
                                ) : vendor.gstinVerificationStatus === 'MISMATCH' ? (
                                  <span className="text-red-700 font-medium inline-flex items-center gap-1">
                                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Checksum Mismatch</span>
                                  </span>
                                ) : (
                                  <span className="text-amber-800 font-medium">Pending GSTIN Check</span>
                                )}
                              </div>
                              {vendor.gstinLiveStatus && (
                                <div
                                  className={`text-[11px] font-medium mt-0.5 ${
                                    vendor.gstinLiveStatus === 'ACTIVE'
                                      ? 'text-emerald-700'
                                      : 'text-red-700'
                                  }`}
                                >
                                  GSTN Portal: {vendor.gstinLiveStatus}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {TDS_SECTION_META[vendor.defaultTdsSection].label}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 text-right whitespace-nowrap">
                              <div className="font-mono tabular-nums font-semibold text-slate-900">
                                {metrics.rating.overallScore !== null
                                  ? `${metrics.rating.overallScore.toFixed(2)} / 5.0`
                                  : 'Unrated'}
                              </div>
                              <div className={`text-xs mt-0.5 ${tierMeta.className}`}>
                                {tierMeta.label}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {metrics.rating.evaluationCount} review
                                {metrics.rating.evaluationCount === 1 ? '' : 's'}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="text-sm font-medium text-slate-900">
                                {formatINRCompact(metrics.certifiedSpendPaise)}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {metrics.billCount} RA bill{metrics.billCount === 1 ? '' : 's'}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                              {metrics.compliance.overdueCount > 0 ? (
                                <div className="text-red-700 font-semibold">
                                  {metrics.compliance.overdueCount} Overdue
                                </div>
                              ) : metrics.compliance.dueSoonCount > 0 ? (
                                <div className="text-amber-800 font-medium">
                                  {metrics.compliance.dueSoonCount} Due Soon
                                </div>
                              ) : metrics.compliance.upcomingCount > 0 ? (
                                <div className="text-slate-700 font-medium">
                                  {metrics.compliance.upcomingCount} Upcoming
                                </div>
                              ) : metrics.compliance.totalTracked > 0 ? (
                                <div className="text-emerald-700 font-medium">All Clear</div>
                              ) : (
                                <div className="text-slate-400">No trackers</div>
                              )}
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {metrics.compliance.compliantCount}/{metrics.compliance.totalTracked}{' '}
                                compliant
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex flex-col items-end gap-1.5">
                                {canManageVendors &&
                                  vendor.gstinVerificationStatus !== 'VERIFIED_CHECKSUM' && (
                                    <button
                                      type="button"
                                      disabled={rowBusyId === vendor.id}
                                      aria-label={`Verify GSTIN for ${vendor.name}`}
                                      onClick={() => handleVerifyExistingVendor(vendor.id)}
                                      className="px-2.5 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-md"
                                    >
                                      {rowBusyId === vendor.id ? 'Checking...' : 'Verify GSTIN'}
                                    </button>
                                  )}

                                {canRateVendors ? (
                                  <button
                                    type="button"
                                    aria-label={`Rate ${vendor.name}`}
                                    onClick={() => {
                                      setActiveRatingVendorId(isExpanded ? null : vendor.id);
                                      setActionError(null);
                                      setRatingRemarks('');
                                    }}
                                    className="px-2.5 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-md inline-flex items-center gap-1"
                                  >
                                    <Star className="w-3 h-3" aria-hidden="true" />
                                    <span>{isExpanded ? 'Close Rating' : 'Rate & Reviews'}</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`View ratings for ${vendor.name}`}
                                    onClick={() =>
                                      setActiveRatingVendorId(isExpanded ? null : vendor.id)
                                    }
                                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                                  >
                                    {isExpanded ? 'Hide Reviews' : 'View Reviews'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Inline Weighted Rating + Review History Panel */}
                          {isExpanded && (
                            <tr className="bg-slate-50/90">
                              <td colSpan={6} className="px-4 py-5">
                                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                                  {/* Left: Submit New Rating (authorized roles) */}
                                  <div className="lg:col-span-6 space-y-4">
                                    <div>
                                      <h3 className="text-xs font-semibold text-slate-900">
                                        {canRateVendors
                                          ? `Submit Site & Commercial Rating for ${vendor.name}`
                                          : `Performance Breakdown — ${vendor.name}`}
                                      </h3>
                                      <p className="text-[11px] text-slate-500 mt-0.5">
                                        Deterministic weights: Quality 30% · Timeliness 30% · Site
                                        Safety 20% · GST &amp; Billing Docs 20%.
                                      </p>
                                    </div>

                                    {canRateVendors ? (
                                      <form
                                        onSubmit={(e) => handleSubmitRating(e, vendor.id)}
                                        className="space-y-3"
                                      >
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                          <div>
                                            <label
                                              htmlFor={`rate-q-${vendor.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              Quality (30%)
                                            </label>
                                            <select
                                              id={`rate-q-${vendor.id}`}
                                              value={qualityScore}
                                              onChange={(e) =>
                                                setQualityScore(Number(e.target.value))
                                              }
                                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                            >
                                              {SCORE_OPTIONS.map((n) => (
                                                <option key={n} value={n}>
                                                  {n} / 5
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div>
                                            <label
                                              htmlFor={`rate-t-${vendor.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              Timeliness (30%)
                                            </label>
                                            <select
                                              id={`rate-t-${vendor.id}`}
                                              value={timelinessScore}
                                              onChange={(e) =>
                                                setTimelinessScore(Number(e.target.value))
                                              }
                                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                            >
                                              {SCORE_OPTIONS.map((n) => (
                                                <option key={n} value={n}>
                                                  {n} / 5
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div>
                                            <label
                                              htmlFor={`rate-s-${vendor.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              Safety EHS (20%)
                                            </label>
                                            <select
                                              id={`rate-s-${vendor.id}`}
                                              value={safetyScore}
                                              onChange={(e) =>
                                                setSafetyScore(Number(e.target.value))
                                              }
                                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                            >
                                              {SCORE_OPTIONS.map((n) => (
                                                <option key={n} value={n}>
                                                  {n} / 5
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div>
                                            <label
                                              htmlFor={`rate-d-${vendor.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              GST &amp; Docs (20%)
                                            </label>
                                            <select
                                              id={`rate-d-${vendor.id}`}
                                              value={documentationScore}
                                              onChange={(e) =>
                                                setDocumentationScore(Number(e.target.value))
                                              }
                                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                            >
                                              {SCORE_OPTIONS.map((n) => (
                                                <option key={n} value={n}>
                                                  {n} / 5
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                          <div>
                                            <label
                                              htmlFor={`rate-proj-${vendor.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              Site / Project Reference
                                            </label>
                                            <select
                                              id={`rate-proj-${vendor.id}`}
                                              value={ratingProjectId}
                                              onChange={(e) => setRatingProjectId(e.target.value)}
                                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                                            >
                                              {hasCompanyWideProjectScope(
                                                workspace.currentUser.role,
                                              ) && (
                                                <option value="">Company-Wide Evaluation</option>
                                              )}
                                              {workspace.projects.map((p) => (
                                                <option key={p.id} value={p.id}>
                                                  {p.code} — {p.name}
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                          <div className="flex items-end">
                                            <div className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs flex items-center justify-between">
                                              <span className="text-slate-500">Weighted Score</span>
                                              <span className="font-mono font-semibold text-slate-900">
                                                {previewComposite.toFixed(2)} / 5.00
                                              </span>
                                            </div>
                                          </div>
                                        </div>

                                        <div>
                                          <label
                                            htmlFor={`rate-remarks-${vendor.id}`}
                                            className="block text-[11px] font-medium text-slate-700 mb-1"
                                          >
                                            Site / QA Verification Remarks
                                          </label>
                                          <input
                                            id={`rate-remarks-${vendor.id}`}
                                            required
                                            value={ratingRemarks}
                                            onChange={(e) => setRatingRemarks(e.target.value)}
                                            placeholder="e.g. Zero honeycombing on slab 14; timely GSTR-1 invoice upload."
                                            className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                                          />
                                        </div>

                                        <div className="flex items-center gap-2">
                                          <button
                                            type="submit"
                                            disabled={ratingBusy}
                                            className="px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md"
                                          >
                                            {ratingBusy ? 'Saving...' : 'Save Evaluation'}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setActiveRatingVendorId(null)}
                                            className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                                          >
                                            Close
                                          </button>
                                        </div>
                                      </form>
                                    ) : (
                                      <p className="text-xs text-slate-600 bg-white border border-slate-200 rounded-md p-3">
                                        External Auditor view is strictly read-only. You can inspect
                                        all historical vendor scores and GSTIN records.
                                      </p>
                                    )}
                                  </div>

                                  {/* Right: Evaluation History */}
                                  <div className="lg:col-span-6 space-y-2.5">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-xs font-semibold text-slate-900">
                                        Recorded Evaluations ({metrics.evaluations.length})
                                      </h4>
                                      {metrics.rating.overallScore !== null && (
                                        <span className="text-[11px] font-mono text-slate-600">
                                          Q {metrics.rating.avgQuality} · T{' '}
                                          {metrics.rating.avgTimeliness} · S{' '}
                                          {metrics.rating.avgSafety} · D{' '}
                                          {metrics.rating.avgDocumentation}
                                        </span>
                                      )}
                                    </div>

                                    {metrics.evaluations.length === 0 ? (
                                      <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-md p-3">
                                        No evaluations recorded for this vendor yet.
                                      </p>
                                    ) : (
                                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                        {metrics.evaluations.map((ev) => {
                                          const proj = workspace.projects.find(
                                            (p) => p.id === ev.projectId,
                                          );
                                          return (
                                            <div
                                              key={ev.id}
                                              className="bg-white border border-slate-200 rounded-md p-3 text-xs space-y-1"
                                            >
                                              <div className="flex items-center justify-between gap-2">
                                                <span className="font-mono font-semibold text-slate-900">
                                                  {ev.compositeScore.toFixed(2)} / 5.00
                                                </span>
                                                <span className="text-[11px] text-slate-500">
                                                  {ev.evaluatedByName} ·{' '}
                                                  {ev.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                                                </span>
                                              </div>
                                              <p className="text-slate-700">{ev.remarks}</p>
                                              <div className="text-[11px] text-slate-400 font-mono">
                                                Q:{ev.qualityScore} T:{ev.timelinessScore} S:
                                                {ev.safetyScore} D:{ev.documentationScore}
                                                {proj ? ` · ${proj.code}` : ''} ·{' '}
                                                {formatISTDateTime(ev.evaluatedAtIso)}
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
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
      )}

      {/* ==================== VIEW 2: COMPLIANCE DUE DATE TRACKER ==================== */}
      {subView === 'COMPLIANCE' && (
        <div className="space-y-5">
          {/* Add Compliance Tracker Form */}
          {showComplianceForm && canManageVendors && (
            <section className="bg-white border border-slate-200 rounded-lg p-6">
              <div className="pb-4 border-b border-slate-200 flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Schedule Statutory or Contractual Compliance Tracker
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Track GSTR-1 ITC reconciliations, EPF/ESIC labour wage challans, BOCW licenses,
                    WC/CAR insurance policies, MSME declarations, and NABL test certificates in IST.
                  </p>
                </div>
              </div>

              {cmpError && (
                <div
                  role="alert"
                  className="mt-4 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {cmpError}
                </div>
              )}

              <form onSubmit={handleCreateCompliance} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label
                      htmlFor="cmp-vendor"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Supplier / Contractor
                    </label>
                    <select
                      id="cmp-vendor"
                      value={cmpVendorId}
                      onChange={(e) => setCmpVendorId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    >
                      {workspace.vendors.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="cmp-category"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Compliance Category
                    </label>
                    <select
                      id="cmp-category"
                      value={cmpCategory}
                      onChange={(e) => setCmpCategory(e.target.value as ComplianceCategory)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    >
                      {(Object.keys(COMPLIANCE_CATEGORY_LABELS) as ComplianceCategory[]).map(
                        (cat) => (
                          <option key={cat} value={cat}>
                            {COMPLIANCE_CATEGORY_LABELS[cat]}
                          </option>
                        ),
                      )}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="cmp-due-date"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Due Date (IST)
                    </label>
                    <input
                      id="cmp-due-date"
                      type="date"
                      required
                      value={cmpDueDate}
                      onChange={(e) => setCmpDueDate(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="cmp-title"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Deliverable / Filing Title
                    </label>
                    <input
                      id="cmp-title"
                      required
                      value={cmpTitle}
                      onChange={(e) => setCmpTitle(e.target.value)}
                      placeholder="e.g. GSTR-1 Dec 2026 Return"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div className="sm:col-span-2 lg:col-span-4">
                    <label
                      htmlFor="cmp-notes"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Compliance / Payment Hold Notes (Optional)
                    </label>
                    <input
                      id="cmp-notes"
                      value={cmpNotes}
                      onChange={(e) => setCmpNotes(e.target.value)}
                      placeholder="e.g. Required before releasing RA-15 retention or final settlement."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowComplianceForm(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={cmpBusy}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
                  >
                    {cmpBusy ? 'Saving...' : 'Save Compliance Tracker'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Compliance Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto">
              {URGENCY_FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setUrgencyFilter(f.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                    urgencyFilter === f.value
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
              aria-label="Search compliance trackers by vendor, category, or reference"
              placeholder="Search compliance item or vendor..."
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-60 focus:outline-none focus:ring-2 focus:ring-amber-600"
            />
          </div>

          {/* Compliance Due Date Matrix Table */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-3 px-4">Supplier / Contractor</th>
                    <th className="py-3 px-3">Statutory Deliverable</th>
                    <th className="py-3 px-3 whitespace-nowrap">Due Date (IST)</th>
                    <th className="py-3 px-3">Status &amp; Filing Reference</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {evaluatedComplianceList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 px-6 text-center text-sm text-slate-500">
                        No compliance due date records match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    evaluatedComplianceList.map(({ item, urgency, statusLabel }) => {
                      const vendor = workspace.vendors.find((v) => v.id === item.vendorId);
                      const isResolving = activeResolveItemId === item.id;

                      return (
                        <React.Fragment key={item.id}>
                          <tr className="hover:bg-slate-50/80 align-top">
                            <td className="py-3.5 px-4 max-w-[230px]">
                              <div className="font-semibold text-slate-900 text-xs sm:text-sm truncate">
                                {vendor?.name ?? item.vendorId}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                                {vendor?.gstin}
                              </div>
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {item.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 max-w-[300px]">
                              <div className="text-xs font-semibold text-slate-900">
                                {item.title}
                              </div>
                              <div className="text-xs text-slate-600 mt-0.5">
                                {COMPLIANCE_CATEGORY_LABELS[item.category]}
                              </div>
                              {item.notes && (
                                <div className="text-xs text-slate-500 mt-1 line-clamp-2">
                                  {item.notes}
                                </div>
                              )}
                            </td>

                            <td className="py-3.5 px-3 whitespace-nowrap">
                              <div className="font-mono text-xs font-semibold text-slate-900 inline-flex items-center gap-1.5">
                                <CalendarClock
                                  className="w-3.5 h-3.5 text-slate-400"
                                  aria-hidden="true"
                                />
                                <span>{item.dueDate}</span>
                              </div>
                              <div className={`text-xs mt-0.5 ${URGENCY_CLASS[urgency]}`}>
                                {statusLabel}
                              </div>
                            </td>

                            <td className="py-3.5 px-3 text-xs max-w-[220px]">
                              <div className={URGENCY_CLASS[urgency]}>
                                {item.status === 'COMPLIANT' ? 'Verified Compliant' : 'Action Pending'}
                              </div>
                              {item.referenceNumber && (
                                <div className="font-mono text-[11px] text-slate-700 mt-0.5 break-all">
                                  Ref: {item.referenceNumber}
                                </div>
                              )}
                              {item.verifiedByName && item.verifiedAtIso && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  By {item.verifiedByName} · {formatISTDateTime(item.verifiedAtIso)}
                                </div>
                              )}
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {canManageVendors ? (
                                item.status === 'PENDING' ? (
                                  <button
                                    type="button"
                                    aria-label={`Record filing for ${item.title}`}
                                    onClick={() => {
                                      setActiveResolveItemId(isResolving ? null : item.id);
                                      setResolveRef(item.referenceNumber ?? '');
                                      setResolveNextDueDate('');
                                      setResolveNotes(item.notes ?? '');
                                      setActionError(null);
                                    }}
                                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 rounded-md"
                                  >
                                    Record Filing
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={rowBusyId === item.id}
                                    aria-label={`Re-open ${item.title}`}
                                    onClick={() => handleReopenCompliance(item.vendorId, item.id)}
                                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                                  >
                                    Re-open
                                  </button>
                                )
                              ) : (
                                <span className="text-xs text-slate-400">Read-Only</span>
                              )}
                            </td>
                          </tr>

                          {/* Inline Compliance Filing Resolution Row */}
                          {isResolving && canManageVendors && (
                            <tr className="bg-emerald-50/40">
                              <td colSpan={5} className="px-4 py-4">
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                                  <div className="sm:col-span-4">
                                    <label
                                      htmlFor={`resolve-ref-${item.id}`}
                                      className="block text-xs font-medium text-slate-700 mb-1"
                                    >
                                      Challan TRRN / GSTR ARN / Policy No. (Required)
                                    </label>
                                    <input
                                      id={`resolve-ref-${item.id}`}
                                      value={resolveRef}
                                      onChange={(e) => setResolveRef(e.target.value)}
                                      placeholder="e.g. ARN-AA271226008192M"
                                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                    />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label
                                      htmlFor={`resolve-date-${item.id}`}
                                      className="block text-xs font-medium text-slate-700 mb-1"
                                    >
                                      Updated Expiry / Due Date (Optional)
                                    </label>
                                    <input
                                      id={`resolve-date-${item.id}`}
                                      type="date"
                                      value={resolveNextDueDate}
                                      onChange={(e) => setResolveNextDueDate(e.target.value)}
                                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono"
                                    />
                                  </div>
                                  <div className="sm:col-span-3">
                                    <label
                                      htmlFor={`resolve-notes-${item.id}`}
                                      className="block text-xs font-medium text-slate-700 mb-1"
                                    >
                                      Verification Note
                                    </label>
                                    <input
                                      id={`resolve-notes-${item.id}`}
                                      value={resolveNotes}
                                      onChange={(e) => setResolveNotes(e.target.value)}
                                      placeholder="Verified against GSTR-2B / ECR portal"
                                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                                    />
                                  </div>
                                  <div className="sm:col-span-2 flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      disabled={rowBusyId === item.id}
                                      onClick={() => handleMarkCompliant(item.vendorId, item.id)}
                                      className="px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>Confirm</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setActiveResolveItemId(null)}
                                      className="px-2 py-2 text-xs text-slate-600 hover:text-slate-900"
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
      )}

      {/* ==================== VIEW 3: STANDALONE GSTIN, GSTR FILINGS & HSN VERIFIER ==================== */}
      {subView === 'GSTIN_VERIFIER' && (
        <div className="space-y-6">
          <VendorGstinVerifierPanel
            companyStateCode={workspace.company.stateCode}
            companyStateName={workspace.company.stateName}
            gstnGateway={workspace.gstnGateway}
            initialGstin=""
            onVerified={(res) => {
              if (res.valid) setLastVerifiedGstin(res.gstin);
            }}
          />

          <GstFilingAndHsnPanel
            vendors={workspace.vendors}
            gstnGateway={workspace.gstnGateway}
            syncedGstin={lastVerifiedGstin}
          />

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Live GST &amp; HSN Integration Architecture (Appyflow + Direct GSTN)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Server-side HTTPS adapters supporting Appyflow Technologies GST/HSN APIs and the
                  official GSTN Public API standard. Secrets remain strictly on the server.
                </p>
              </div>
              <span
                className={`text-xs font-mono font-medium ${
                  workspace.gstnGateway.configured ? 'text-emerald-700' : 'text-amber-800'
                }`}
              >
                {workspace.gstnGateway.activeProvider === 'APPYFLOW'
                  ? `Active · Appyflow (${workspace.gstnGateway.appyflowHost ?? 'appyflow.in'})`
                  : workspace.gstnGateway.activeProvider === 'GSTN_DIRECT'
                    ? `Active · GSTN ${workspace.gstnGateway.protocolVersion} (${workspace.gstnGateway.endpointHost})`
                    : `Standby · Set APPYFLOW_KEY_SECRET or GSTN_* in Settings → Secrets`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                <div className="font-mono font-semibold text-slate-900">
                  Appyflow · /api/verifyGST
                </div>
                <p className="text-slate-600">
                  Server-side HTTPS <span className="font-mono">POST</span> sending{' '}
                  <span className="font-mono">key_secret</span> in JSON body (never URL query logs)
                  to verify taxpayer legal name, trade name, active status, and principal address.
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                <div className="font-mono font-semibold text-slate-900">
                  Appyflow · GSTR Filings &amp; M/Q
                </div>
                <p className="text-slate-600">
                  Queries <span className="font-mono">/api/GST/filing-details</span> (
                  <span className="font-mono">EFiledlist</span> ARNs) and{' '}
                  <span className="font-mono">/api/GST/filing-frequency</span> (Q1–Q4 Monthly vs.
                  QRMP) by Indian Financial Year (<span className="font-mono">YYYY-YY</span>).
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                <div className="font-mono font-semibold text-slate-900">
                  Appyflow · /api/hsn_code_details
                </div>
                <p className="text-slate-600">
                  Looks up official HSN (materials) and SAC (construction services) chapters, GST
                  slabs, rate revisions, and cess schedules before posting BOQ invoices.
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                <div className="font-mono font-semibold text-slate-900">
                  Direct GSTN · {workspace.gstnGateway.protocolVersion} Fallback
                </div>
                <p className="text-slate-600">
                  Includes full GSTN <span className="font-mono">REQ1/REQ2/REQ3</span> (AES-256-ECB
                  + HMAC-SHA256) and <span className="font-mono">RES7/RES3</span> parsing. Scope
                  certified spend:{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {formatINR(
                      workspace.paymentRequests
                        .filter(
                          (b) =>
                            (b.status === 'APPROVED' || b.status === 'PAID') &&
                            (selectedProjectId === 'ALL' || b.projectId === selectedProjectId),
                        )
                        .reduce((sum, b) => sum + b.grossInvoicePaise, 0),
                    )}
                  </span>
                  .
                </p>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
