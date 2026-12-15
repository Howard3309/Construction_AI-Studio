import React, { useEffect, useState } from 'react';
import { AlertTriangle, FileCheck2, Search } from 'lucide-react';
import type {
  GstnGatewayStatus,
  GstrFilingDetailsResult,
  GstrFilingFrequencyResult,
  HsnLookupResult,
  Vendor,
} from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface GstFilingAndHsnPanelProps {
  vendors: Vendor[];
  gstnGateway: GstnGatewayStatus;
  syncedGstin?: string;
}

const FINANCIAL_YEARS = ['2026-27', '2025-26', '2024-25', '2023-24', '2022-23', '2019-20'] as const;

const SAMPLE_HSN_CODES: ReadonlyArray<{ code: string; label: string }> = [
  { code: '9954', label: '9954 · Construction' },
  { code: '7214', label: '7214 · TMT Steel' },
  { code: '2523', label: '2523 · Cement' },
  { code: '998319', label: '998319 · Tech SAC' },
  { code: '6110', label: '6110 · Sample HSN' },
];

export function GstFilingAndHsnPanel({
  vendors,
  gstnGateway,
  syncedGstin,
}: GstFilingAndHsnPanelProps) {
  // GSTR Filing Details + M/Q Frequency state
  const [filingGstin, setFilingGstin] = useState(syncedGstin || vendors[0]?.gstin || '');
  const [financialYear, setFinancialYear] = useState<string>('2025-26');
  const [filingDetails, setFilingDetails] = useState<GstrFilingDetailsResult | null>(null);
  const [filingFrequency, setFilingFrequency] = useState<GstrFilingFrequencyResult | null>(null);
  const [filingError, setFilingError] = useState<string | null>(null);
  const [filingBusy, setFilingBusy] = useState(false);

  useEffect(() => {
    if (syncedGstin && syncedGstin.length === 15) {
      setFilingGstin(syncedGstin);
    }
  }, [syncedGstin]);

  // HSN / SAC Lookup state
  const [hsnInput, setHsnInput] = useState('9954');
  const [hsnResult, setHsnResult] = useState<HsnLookupResult | null>(null);
  const [hsnError, setHsnError] = useState<string | null>(null);
  const [hsnBusy, setHsnBusy] = useState(false);

  const handleFetchFilings = async (e: React.FormEvent) => {
    e.preventDefault();
    setFilingError(null);
    const cleaned = filingGstin.trim().toUpperCase();
    if (!cleaned) {
      setFilingError('Select a vendor or enter a 15-character GSTIN.');
      return;
    }
    setFilingBusy(true);
    try {
      const [detailsRes, freqRes] = await Promise.all([
        api.getGstFilingDetails({ gstin: cleaned, year: financialYear }),
        api.getGstFilingFrequency({ gstin: cleaned, year: financialYear }),
      ]);
      setFilingDetails(detailsRes.result);
      setFilingFrequency(freqRes.result);
    } catch (err) {
      setFilingError(
        err instanceof Error ? err.message : 'Unable to fetch GSTR filing records.',
      );
    } finally {
      setFilingBusy(false);
    }
  };

  const handleLookupHsn = async (e: React.FormEvent) => {
    e.preventDefault();
    setHsnError(null);
    const cleaned = hsnInput.trim();
    if (!cleaned) {
      setHsnError('Enter a 2 to 8 digit HSN or SAC code.');
      return;
    }
    setHsnBusy(true);
    try {
      const res = await api.lookupHsnCode({ hsnCode: cleaned });
      setHsnResult(res.result);
    } catch (err) {
      setHsnError(err instanceof Error ? err.message : 'Unable to lookup HSN / SAC code.');
    } finally {
      setHsnBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* LEFT (7 cols): GSTR Filing History & M/Q Filing Frequency */}
      <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              GSTR Filing History &amp; Frequency (M / Q)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Queries supplier GSTR-1 / GSTR-3B return filings and quarterly Monthly vs. QRMP
              preferences via Appyflow GST API before releasing vendor RA bills.
            </p>
          </div>
          <span
            className={`text-[11px] font-mono font-medium ${
              gstnGateway.appyflowConfigured ? 'text-emerald-700' : 'text-slate-600'
            }`}
          >
            {gstnGateway.appyflowConfigured ? 'Appyflow Live' : 'Appyflow Standby'}
          </span>
        </div>

        <form onSubmit={handleFetchFilings} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="filing-vendor-select"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Quick-Pick Empaneled Vendor
              </label>
              <select
                id="filing-vendor-select"
                value={vendors.some((v) => v.gstin === filingGstin) ? filingGstin : ''}
                onChange={(e) => {
                  if (e.target.value) setFilingGstin(e.target.value);
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md h-[38px]"
              >
                <option value="">Custom GSTIN…</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.gstin}>
                    {v.name} ({v.gstin})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="filing-gstin-input"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Supplier GSTIN
              </label>
              <input
                id="filing-gstin-input"
                value={filingGstin}
                onChange={(e) => setFilingGstin(e.target.value.toUpperCase())}
                maxLength={15}
                placeholder="e.g. 27AADCS3910B1ZU"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono uppercase h-[38px]"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="filing-fy-select"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Financial Year
              </label>
              <select
                id="filing-fy-select"
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md font-mono h-[38px]"
              >
                {FINANCIAL_YEARS.map((fy) => (
                  <option key={fy} value={fy}>
                    FY {fy}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] font-mono text-slate-500">
              POST /api/GST/filing-details &amp; /api/GST/filing-frequency
            </span>
            <button
              type="submit"
              disabled={filingBusy}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md inline-flex items-center gap-1.5"
            >
              <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{filingBusy ? 'Fetching Filings...' : 'Fetch GSTR Filings & Frequency'}</span>
            </button>
          </div>
        </form>

        {filingError && (
          <div
            role="alert"
            className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
          >
            {filingError}
          </div>
        )}

        {filingDetails && (
          <div className="space-y-4">
            {filingDetails.status === 'NOT_CONFIGURED' ? (
              <div className="p-4 bg-amber-50/60 border border-amber-200 rounded-md text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-amber-900">
                    Appyflow GSTR Filing API Standby (HTTP 412)
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    No Fabricated Filing Records
                  </span>
                </div>
                <p className="text-slate-700">
                  Server secret <span className="font-mono font-semibold">APPYFLOW_KEY_SECRET</span>{' '}
                  is not configured yet. Add it in <span className="font-medium">Settings → Secrets</span>{' '}
                  to fetch live GSTR-1 / GSTR-3B return filings and Q1–Q4 Monthly/QRMP preferences for{' '}
                  <span className="font-mono">{filingDetails.gstin}</span> (FY{' '}
                  {filingDetails.financialYear}).
                </p>
              </div>
            ) : filingDetails.status === 'LIVE_VERIFIED' ? (
              <div className="space-y-4">
                {filingFrequency && filingFrequency.quarters.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {filingFrequency.quarters.map((q) => (
                      <div
                        key={q.quarter}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs"
                      >
                        <div className="font-mono font-semibold text-slate-900">{q.quarter}</div>
                        <div className="text-slate-600 mt-0.5">{q.preferenceLabel}</div>
                      </div>
                    ))}
                  </div>
                )}

                {filingDetails.filings.length === 0 ? (
                  <p className="text-xs text-slate-500 p-3 bg-slate-50 border border-slate-200 rounded-md">
                    No e-filed GST returns reported for {filingDetails.gstin} in FY{' '}
                    {filingDetails.financialYear}.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-medium">
                          <th className="py-2 px-3">Return</th>
                          <th className="py-2 px-3">Period</th>
                          <th className="py-2 px-3">Filed Date</th>
                          <th className="py-2 px-3">ARN</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filingDetails.filings.map((f) => (
                          <tr key={`${f.arn}-${f.returnPeriod}-${f.returnType}`}>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                              {f.returnType}
                            </td>
                            <td className="py-2 px-3 text-slate-700">{f.returnPeriodLabel}</td>
                            <td className="py-2 px-3 font-mono text-slate-700">
                              {f.dateOfFiling}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-600">{f.arn}</td>
                            <td className="py-2 px-3 font-medium text-emerald-700">
                              {f.status} ({f.modeOfFiling})
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="font-semibold">
                    {filingDetails.status === 'NOT_FOUND'
                      ? 'No GSTR Filings Found'
                      : 'Appyflow API Error'}
                  </span>
                  <p className="mt-0.5">{filingDetails.message}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* RIGHT (5 cols): HSN / SAC GST Rate Lookup */}
      <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              HSN &amp; SAC GST Rate Lookup
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Verifies official GST tax slabs, chapter descriptions, and cess rules for construction
              materials (HSN) and works contracts / engineering services (SAC).
            </p>
          </div>
        </div>

        <form onSubmit={handleLookupHsn} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-end">
            <div className="flex-1">
              <label
                htmlFor="hsn-code-input"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                HSN / SAC Code (2–8 Digits)
              </label>
              <input
                id="hsn-code-input"
                value={hsnInput}
                onChange={(e) => setHsnInput(e.target.value.replace(/[^0-9]/g, ''))}
                maxLength={8}
                placeholder="e.g. 9954 or 7214"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono h-[38px]"
              />
            </div>
            <button
              type="submit"
              disabled={hsnBusy}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md inline-flex items-center justify-center gap-1.5 whitespace-nowrap h-[38px]"
            >
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{hsnBusy ? 'Looking Up...' : 'Lookup HSN / SAC'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {SAMPLE_HSN_CODES.map((sample) => (
              <button
                key={sample.code}
                type="button"
                onClick={() => setHsnInput(sample.code)}
                className={`px-2 py-1 text-[11px] font-mono rounded border transition-colors ${
                  hsnInput === sample.code
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {sample.label}
              </button>
            ))}
          </div>
        </form>

        {hsnError && (
          <div
            role="alert"
            className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
          >
            {hsnError}
          </div>
        )}

        {hsnResult && (
          <div>
            {hsnResult.status === 'NOT_CONFIGURED' ? (
              <div className="p-4 bg-amber-50/60 border border-amber-200 rounded-md text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-amber-900">
                    Appyflow HSN / SAC API Standby (HTTP 412)
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    POST {hsnResult.endpointPath}
                  </span>
                </div>
                <p className="text-slate-700">
                  Configure <span className="font-mono font-semibold">APPYFLOW_KEY_SECRET</span> in
                  server <span className="font-medium">Settings → Secrets</span> to fetch live GST
                  slabs, chapter names, and cess rules for code{' '}
                  <span className="font-mono font-semibold">{hsnResult.hsnCode}</span>.
                </p>
              </div>
            ) : hsnResult.status === 'LIVE_VERIFIED' && hsnResult.details ? (
              <div className="p-4 bg-emerald-50/50 border border-emerald-200 rounded-md text-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-slate-900">
                    {hsnResult.details.codeType} {hsnResult.details.hsnCode}
                  </span>
                  <span className="font-mono font-semibold text-emerald-800">
                    GST Rate: {hsnResult.details.rate}%
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
                  <div>
                    <dt className="text-slate-500">Chapter</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {hsnResult.details.chapterNumber !== null
                        ? `Ch. ${hsnResult.details.chapterNumber} — `
                        : ''}
                      {hsnResult.details.chapterName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Effective Date</dt>
                    <dd className="font-mono font-medium text-slate-900 mt-0.5">
                      {hsnResult.details.effectiveDate}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Official Description</dt>
                    <dd className="text-slate-800 mt-0.5">{hsnResult.details.description}</dd>
                  </div>
                  {hsnResult.details.rateRevision && (
                    <div>
                      <dt className="text-slate-500">Rate Revision History</dt>
                      <dd className="font-mono text-slate-700 mt-0.5">
                        {hsnResult.details.rateRevision}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-slate-500">Compensation Cess</dt>
                    <dd className="text-slate-700 mt-0.5">{hsnResult.details.cess}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                <span className="font-semibold">
                  {hsnResult.status === 'NOT_FOUND' ? 'Code Not Found' : 'HSN API Error'}:
                </span>{' '}
                {hsnResult.message}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
