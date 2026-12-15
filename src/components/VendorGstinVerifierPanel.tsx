import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Globe,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { TDS_SECTION_META, formatISTDateTime } from '../domain/finance.ts';
import type { GstinVerificationResult, GstnGatewayStatus } from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface VendorGstinVerifierPanelProps {
  companyStateCode: string;
  companyStateName: string;
  gstnGateway?: GstnGatewayStatus;
  initialGstin?: string;
  onVerified?: (result: GstinVerificationResult) => void;
  compact?: boolean;
}

export function VendorGstinVerifierPanel({
  companyStateCode,
  companyStateName,
  gstnGateway,
  initialGstin = '',
  onVerified,
  compact = false,
}: VendorGstinVerifierPanelProps) {
  const [gstinInput, setGstinInput] = useState(initialGstin);
  const [result, setResult] = useState<GstinVerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = gstinInput.trim().toUpperCase();
    if (!cleaned) {
      setError('Enter a 15-character Indian GSTIN to fetch details.');
      return;
    }
    setBusy(true);
    try {
      const response = await api.verifyGstin({ gstin: cleaned });
      setResult(response.verification);
      if (onVerified) {
        onVerified(response.verification);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify GSTIN.');
    } finally {
      setBusy(false);
    }
  };

  const liveLookup = result?.liveLookup;
  const tp = liveLookup?.status === 'LIVE_VERIFIED' ? liveLookup.taxpayer : undefined;

  return (
    <section
      className={`bg-white border border-slate-200 rounded-lg ${compact ? 'p-4' : 'p-6'} space-y-5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Indian GSTIN Complete Taxpayer Lookup &amp; Verification
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Enter any 15-character Indian GSTIN to fetch full legal &amp; trade name, registration
            status, constitution, jurisdiction codes, business activities, principal &amp;
            additional addresses, plus {companyStateName} ({companyStateCode}) GST/TDS mapping.
          </p>
        </div>
        <div className="text-right">
          <span
            className={`text-[11px] font-mono font-medium ${
              gstnGateway?.configured ? 'text-emerald-700' : 'text-slate-600'
            }`}
          >
            {gstnGateway?.activeProvider === 'APPYFLOW'
              ? 'Appyflow GST API Connected'
              : gstnGateway?.activeProvider === 'GSTN_DIRECT'
                ? `GSTN API ${gstnGateway.protocolVersion} Connected`
                : `Mod-36 + Appyflow / GSTN ${gstnGateway?.protocolVersion ?? 'v0.1'} Standby`}
          </span>
        </div>
      </div>

      <form
        onSubmit={handleVerify}
        className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end"
      >
        <div className="flex-1">
          <label
            htmlFor="standalone-gstin-input"
            className="block text-xs font-medium text-slate-700 mb-1"
          >
            15-Character Supplier / Contractor GSTIN
          </label>
          <input
            id="standalone-gstin-input"
            value={gstinInput}
            onChange={(e) => setGstinInput(e.target.value.toUpperCase())}
            maxLength={15}
            placeholder="e.g. 03DOXPM4071K1ZE or 27AADCS3910B1ZU"
            className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-amber-600"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md inline-flex items-center justify-center gap-1.5 whitespace-nowrap h-[38px]"
        >
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          <span>{busy ? 'Fetching GST Details...' : 'Fetch GST Details'}</span>
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {error}
        </div>
      )}

      {result && (
        <div
          className={`p-4 sm:p-5 rounded-md border space-y-5 ${
            result.valid
              ? 'bg-emerald-50/40 border-emerald-200'
              : 'bg-red-50/50 border-red-200'
          }`}
        >
          {/* Verification Header */}
          <div className="flex items-start gap-2.5">
            {result.valid ? (
              <CheckCircle2
                className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            ) : (
              <AlertTriangle
                className="w-4 h-4 text-red-700 shrink-0 mt-0.5"
                aria-hidden="true"
              />
            )}
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-slate-900">
                    {result.gstin}
                  </span>
                  <span
                    className={`text-xs font-medium ${
                      result.valid ? 'text-emerald-800' : 'text-red-800'
                    }`}
                  >
                    {result.valid
                      ? result.verificationBasis === 'APPYFLOW_GST_API'
                        ? 'Live Taxpayer Record Verified via Appyflow GST API'
                        : result.verificationBasis === 'GSTN_PUBLIC_API'
                          ? 'Live Taxpayer Record Verified via GSTN Public API'
                          : 'Valid Indian GSTIN (Mod-36 Checksum Passed)'
                      : 'GSTIN Verification Failed'}
                  </span>
                </div>
                {tp && (
                  <span
                    className={`font-mono text-xs font-semibold ${
                      tp.registrationStatus === 'ACTIVE'
                        ? 'text-emerald-700'
                        : tp.registrationStatus === 'CANCELLED'
                          ? 'text-red-700'
                          : 'text-amber-800'
                    }`}
                  >
                    GST Status: {tp.registrationStatusRaw}
                  </span>
                )}
              </div>

              {result.issues.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-red-800 list-disc pl-4">
                  {result.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* LIVE TAXPAYER DOSSIER (Complete details from Appyflow / GSTN) */}
          {tp && liveLookup && (
            <div className="bg-white border border-emerald-200 rounded-md divide-y divide-slate-200">
              {/* 1. Business Identity Banner */}
              <div className="p-4 flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    <Building2 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    <span>Trade Name &amp; Legal Name</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">{tp.tradeName}</h3>
                  <p className="text-xs text-slate-700">
                    Legal Name: <span className="font-medium text-slate-900">{tp.legalName}</span>
                  </p>
                </div>
                <div className="text-left sm:text-right text-xs space-y-0.5">
                  <div className="font-mono text-slate-500">
                    {liveLookup.provider === 'APPYFLOW' ? 'POST' : 'GET'} {liveLookup.endpointPath}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    HTTP {liveLookup.httpStatus} · Checked{' '}
                    {formatISTDateTime(liveLookup.checkedAtIso)}
                  </div>
                </div>
              </div>

              {/* 2. Registration, Constitution & Jurisdiction Grid */}
              <div className="p-4">
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Registration Status</dt>
                    <dd
                      className={`font-semibold mt-0.5 ${
                        tp.registrationStatus === 'ACTIVE'
                          ? 'text-emerald-700'
                          : 'text-red-700'
                      }`}
                    >
                      {tp.registrationStatusRaw}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Constitution of Business</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">{tp.constitution}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Taxpayer Type</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">{tp.taxpayerType}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">PAN Number</dt>
                    <dd className="font-mono font-medium text-slate-900 mt-0.5">
                      {tp.panNumber || result.pan || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Date of Registration</dt>
                    <dd className="font-mono font-medium text-slate-900 mt-0.5">
                      {tp.registrationDate || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Date of Cancellation</dt>
                    <dd className="font-mono font-medium text-slate-900 mt-0.5">
                      {tp.cancellationDate || 'Not Cancelled'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">State Jurisdiction</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {tp.stateJurisdiction || '—'}
                      {tp.stateJurisdictionCode ? (
                        <span className="font-mono text-slate-500 ml-1">
                          ({tp.stateJurisdictionCode})
                        </span>
                      ) : null}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Central Jurisdiction</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {tp.centralJurisdiction || '—'}
                      {tp.centralJurisdictionCode ? (
                        <span className="font-mono text-slate-500 ml-1">
                          ({tp.centralJurisdictionCode})
                        </span>
                      ) : null}
                    </dd>
                  </div>
                  {tp.lastUpdated && (
                    <div>
                      <dt className="text-slate-500">Last Updated</dt>
                      <dd className="font-mono font-medium text-slate-900 mt-0.5">
                        {tp.lastUpdated}
                      </dd>
                    </div>
                  )}
                  {tp.complianceFilingFrequency !== undefined && (
                    <div>
                      <dt className="text-slate-500">Filing Frequency (Profile)</dt>
                      <dd className="font-medium text-slate-900 mt-0.5">
                        {tp.complianceFilingFrequency || 'Not Specified'}
                      </dd>
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Nature of Business Activities</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {tp.natureOfBusiness.length > 0
                        ? tp.natureOfBusiness.join(' · ')
                        : tp.principalPlaceNature || 'Not Listed'}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* 3. Principal & Additional Places of Business */}
              <div className="p-4 space-y-3 text-xs">
                <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                  <MapPin className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  <span>
                    Principal Place of Business
                    {tp.principalPlaceNature ? ` (${tp.principalPlaceNature})` : ''}
                  </span>
                </div>

                <p className="text-slate-800 font-medium">
                  {tp.principalAddress || 'Address not returned by GST portal.'}
                </p>

                {tp.principalAddressParts && (
                  <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-2 border-t border-slate-100">
                    <div>
                      <dt className="text-[11px] text-slate-500">Building / Shop</dt>
                      <dd className="text-slate-800 mt-0.5">
                        {[
                          tp.principalAddressParts.buildingNo,
                          tp.principalAddressParts.floorNo,
                          tp.principalAddressParts.buildingName,
                        ]
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500">Street</dt>
                      <dd className="text-slate-800 mt-0.5">
                        {tp.principalAddressParts.street || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500">Locality</dt>
                      <dd className="text-slate-800 mt-0.5">
                        {tp.principalAddressParts.locality || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500">District / City</dt>
                      <dd className="text-slate-800 mt-0.5">
                        {[tp.principalAddressParts.city, tp.principalAddressParts.district]
                          .filter(Boolean)
                          .join(', ') || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500">State</dt>
                      <dd className="text-slate-800 mt-0.5">
                        {tp.principalAddressParts.state || result.stateName}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500">PIN Code</dt>
                      <dd className="font-mono font-medium text-slate-900 mt-0.5">
                        {tp.principalAddressParts.pincode || '—'}
                      </dd>
                    </div>
                  </dl>
                )}

                {tp.additionalPlaces.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <div className="font-semibold text-slate-800">
                      Additional Places of Business ({tp.additionalPlaces.length})
                    </div>
                    <ul className="space-y-1 text-slate-700 list-disc pl-4">
                      {tp.additionalPlaces.map((place, idx) => (
                        <li key={`${place.address}-${idx}`}>
                          {place.nature ? (
                            <span className="font-medium text-slate-900">{place.nature}: </span>
                          ) : null}
                          {place.address}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* 4. Embedded Filings (if returned by /api/verifyGST) */}
              {tp.embeddedFilings && tp.embeddedFilings.length > 0 && (
                <div className="p-4 space-y-2 text-xs">
                  <div className="font-semibold text-slate-900">
                    Recent GST Filings ({tp.embeddedFilings.length})
                  </div>
                  <div className="overflow-x-auto border border-slate-200 rounded">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                          <th className="py-1.5 px-3">Return</th>
                          <th className="py-1.5 px-3">Period</th>
                          <th className="py-1.5 px-3">Filed Date</th>
                          <th className="py-1.5 px-3">ARN</th>
                          <th className="py-1.5 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {tp.embeddedFilings.map((f) => (
                          <tr key={`${f.arn}-${f.returnPeriod}-${f.returnType}`}>
                            <td className="py-1.5 px-3 font-mono font-semibold text-slate-900">
                              {f.returnType}
                            </td>
                            <td className="py-1.5 px-3">{f.returnPeriodLabel}</td>
                            <td className="py-1.5 px-3 font-mono">{f.dateOfFiling}</td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">{f.arn}</td>
                            <td className="py-1.5 px-3 text-emerald-700 font-medium">
                              {f.status}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Deterministic Construction Tax & Checksum Mapping (Always shown) */}
          <dl className="pt-3 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-500">State / UT Jurisdiction</dt>
              <dd className="font-medium text-slate-900 mt-0.5">
                {result.stateCode} — {result.stateName}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Extracted PAN</dt>
              <dd className="font-mono font-medium text-slate-900 mt-0.5">
                {result.pan || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">PAN Constitution Mapping</dt>
              <dd className="font-medium text-slate-900 mt-0.5">{result.entityTypeLabel}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Supply Mode vs. {companyStateName}</dt>
              <dd className="font-medium text-slate-900 mt-0.5">
                {result.supplyTypeRelativeToCompany === 'INTRA_STATE'
                  ? 'Intra-State (CGST + SGST)'
                  : result.supplyTypeRelativeToCompany === 'INTER_STATE'
                    ? 'Inter-State (IGST)'
                    : 'Undetermined'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Recommended TDS Section</dt>
              <dd className="font-medium text-slate-900 mt-0.5">
                {TDS_SECTION_META[result.recommendedTdsSection].label}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Mod-36 Check Digit</dt>
              <dd className="font-mono font-medium text-slate-900 mt-0.5">
                {result.checksumValid
                  ? `Verified ('${result.gstin[14] ?? ''}')`
                  : result.expectedCheckDigit
                    ? `Mismatch (expected '${result.expectedCheckDigit}')`
                    : 'Invalid'}
              </dd>
            </div>
          </dl>

          {/* Standby or Error State for Live Lookup */}
          {liveLookup && liveLookup.status !== 'LIVE_VERIFIED' && (
            <div className="pt-3 border-t border-slate-200/80">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Globe className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                  <span>Live GST Taxpayer Lookup</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500 break-all">
                  {liveLookup.endpointPath}
                </span>
              </div>

              {liveLookup.status === 'SANDBOX_SAMPLE' ? (
                <div className="p-3.5 bg-amber-50/70 border border-amber-300 rounded-md text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-950">
                      Appyflow Free Sandbox Mode — Paid Credits Required for Live Taxpayer Data
                    </span>
                    <span className="font-mono text-[11px] text-amber-800">
                      Sample Record Blocked
                    </span>
                  </div>
                  <p className="text-amber-950">{liveLookup.message}</p>
                  {liveLookup.requestedGstin &&
                    liveLookup.returnedGstin &&
                    liveLookup.returnedGstin !== liveLookup.requestedGstin && (
                      <div className="text-[11px] font-mono text-amber-900 bg-white/80 border border-amber-200 rounded px-2.5 py-1.5">
                        Requested: <span className="font-semibold">{liveLookup.requestedGstin}</span>{' '}
                        · Returned Sample:{' '}
                        <span className="font-semibold">{liveLookup.returnedGstin}</span> (ignored so
                        wrong company details are never shown)
                      </div>
                    )}
                  {liveLookup.providerMessage && (
                    <div className="text-[11px] text-slate-700 bg-white border border-amber-200 rounded px-2.5 py-1.5 break-words">
                      <span className="font-semibold text-slate-900">Appyflow Notice: </span>
                      {liveLookup.providerMessage}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-600">
                    The deterministic GSTIN analysis above ({result.stateName}, PAN {result.pan},{' '}
                    {result.entityTypeLabel}, Mod-36 checksum) is computed for{' '}
                    <span className="font-mono font-medium text-slate-900">{result.gstin}</span>.
                    Once paid credits are active on your Appyflow key, live legal name, trade name,
                    status, and addresses for every GSTIN will appear here automatically.
                  </p>
                </div>
              ) : liveLookup.status === 'NOT_CONFIGURED' ? (
                <div className="p-3.5 bg-white border border-amber-200 rounded-md text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-900">
                      Live GST Gateway Standby (HTTP 412 — Server Credentials Unset)
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      No Fabricated Portal Data
                    </span>
                  </div>
                  <p className="text-slate-600">{liveLookup.message}</p>
                  {liveLookup.missingEnvVars && liveLookup.missingEnvVars.length > 0 && (
                    <div className="pt-1 text-[11px] text-slate-600">
                      Fastest setup in server{' '}
                      <span className="font-medium">Settings → Secrets</span>:{' '}
                      <span className="font-mono font-semibold text-slate-900">
                        APPYFLOW_KEY_SECRET
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3.5 bg-white border border-red-200 rounded-md text-xs space-y-1.5">
                  <div className="font-semibold text-red-800">
                    {liveLookup.status === 'NOT_FOUND'
                      ? 'Taxpayer Not Found on GST Portal'
                      : 'GST Gateway Response Notice'}{' '}
                    {liveLookup.httpStatus ? `(HTTP ${liveLookup.httpStatus})` : ''}
                  </div>
                  <p className="text-slate-700">
                    {liveLookup.errorCode ? (
                      <span className="font-mono font-semibold mr-1.5">
                        [{liveLookup.errorCode}]
                      </span>
                    ) : null}
                    {liveLookup.message}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
