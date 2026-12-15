import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { formatISTDateTime, getTodayISTDateString } from '../domain/finance.ts';
import { authorizeAction } from '../domain/rbac.ts';
import type { SiteDpr, WorkspacePayload } from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface SiteProgressSectionProps {
  workspace: WorkspacePayload;
  selectedProjectId: string;
  onRefresh: () => Promise<void>;
}

const WEATHER_LABELS: Record<SiteDpr['weather'], string> = {
  CLEAR: 'Clear',
  HUMID: 'Humid',
  LIGHT_RAIN: 'Light Monsoon Shower',
  HEAVY_RAIN: 'Heavy Rain (Work Halted)',
};

export function SiteProgressSection({
  workspace,
  selectedProjectId,
  onRefresh,
}: SiteProgressSectionProps) {
  const [showDprForm, setShowDprForm] = useState(false);
  const defaultProjectId =
    selectedProjectId !== 'ALL' ? selectedProjectId : workspace.projects[0]?.id ?? '';
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [reportDate, setReportDate] = useState(getTodayISTDateString());
  const [weather, setWeather] = useState<SiteDpr['weather']>('CLEAR');
  const [skilledLabourCount, setSkilledLabourCount] = useState('72');
  const [unskilledLabourCount, setUnskilledLabourCount] = useState('96');
  const [concretePouredCum, setConcretePouredCum] = useState('110');
  const [steelConsumedMt, setSteelConsumedMt] = useState('14.5');
  const [safetyIncidentCount, setSafetyIncidentCount] = useState('0');
  const [milestoneSummary, setMilestoneSummary] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const scopedDprs = workspace.dprs.filter(
    (d) => selectedProjectId === 'ALL' || d.projectId === selectedProjectId,
  );

  const canLogDpr = workspace.projects.some(
    (p) =>
      authorizeAction({
        user: workspace.currentUser,
        action: 'LOG_SITE_DPR',
        targetCompanyId: p.companyId,
        targetProjectId: p.id,
      }).allowed,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await api.createDpr({
        projectId,
        reportDate,
        weather,
        skilledLabourCount: Number(skilledLabourCount),
        unskilledLabourCount: Number(unskilledLabourCount),
        concretePouredCum: Number(concretePouredCum),
        steelConsumedMt: Number(steelConsumedMt),
        safetyIncidentCount: Number(safetyIncidentCount),
        milestoneSummary,
      });
      await onRefresh();
      setShowDprForm(false);
      setMilestoneSummary('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to log DPR.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Site Daily Progress Reports (DPR)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Site manpower, RMC concrete pour (m³), reinforcement steel consumption (MT), and HSE
              logs recorded in IST.
            </p>
          </div>
          {canLogDpr && (
            <button
              type="button"
              onClick={() => {
                setShowDprForm((prev) => !prev);
                setFormError(null);
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {showDprForm ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Close DPR Form</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Log Site DPR</span>
                </>
              )}
            </button>
          )}
        </div>

        {showDprForm && canLogDpr && (
          <form
            onSubmit={handleSubmit}
            className="p-6 bg-slate-50 border-b border-slate-200 space-y-4"
          >
            {formError && (
              <div
                role="alert"
                className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="dpr-project" className="block text-xs font-medium text-slate-700 mb-1">
                  Project Site
                </label>
                <select
                  id="dpr-project"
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
                <label htmlFor="dpr-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Report Date (IST)
                </label>
                <input
                  id="dpr-date"
                  type="date"
                  required
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label htmlFor="dpr-weather" className="block text-xs font-medium text-slate-700 mb-1">
                  Site Weather
                </label>
                <select
                  id="dpr-weather"
                  value={weather}
                  onChange={(e) => setWeather(e.target.value as SiteDpr['weather'])}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {(Object.keys(WEATHER_LABELS) as SiteDpr['weather'][]).map((w) => (
                    <option key={w} value={w}>
                      {WEATHER_LABELS[w]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dpr-skilled" className="block text-xs font-medium text-slate-700 mb-1">
                  Skilled Workforce (Masons / Fitters)
                </label>
                <input
                  id="dpr-skilled"
                  type="number"
                  min="0"
                  required
                  value={skilledLabourCount}
                  onChange={(e) => setSkilledLabourCount(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="dpr-unskilled" className="block text-xs font-medium text-slate-700 mb-1">
                  Helpers / Unskilled Labour
                </label>
                <input
                  id="dpr-unskilled"
                  type="number"
                  min="0"
                  required
                  value={unskilledLabourCount}
                  onChange={(e) => setUnskilledLabourCount(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="dpr-rmc" className="block text-xs font-medium text-slate-700 mb-1">
                  RMC Concrete Poured (m³)
                </label>
                <input
                  id="dpr-rmc"
                  type="number"
                  min="0"
                  step="0.5"
                  required
                  value={concretePouredCum}
                  onChange={(e) => setConcretePouredCum(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="dpr-steel" className="block text-xs font-medium text-slate-700 mb-1">
                  TMT Steel Consumed (MT)
                </label>
                <input
                  id="dpr-steel"
                  type="number"
                  min="0"
                  step="0.1"
                  required
                  value={steelConsumedMt}
                  onChange={(e) => setSteelConsumedMt(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="dpr-safety" className="block text-xs font-medium text-slate-700 mb-1">
                  Safety / LTI Incidents
                </label>
                <input
                  id="dpr-safety"
                  type="number"
                  min="0"
                  required
                  value={safetyIncidentCount}
                  onChange={(e) => setSafetyIncidentCount(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono tabular-nums"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="dpr-summary" className="block text-xs font-medium text-slate-700 mb-1">
                  Site Milestone & Quality Summary
                </label>
                <input
                  id="dpr-summary"
                  required
                  value={milestoneSummary}
                  onChange={(e) => setMilestoneSummary(e.target.value)}
                  placeholder="Tower B 14th floor shuttering checked by structural consultant; cube test batch #41 logged."
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDprForm(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
              >
                {submitting ? 'Saving DPR...' : 'Submit Site DPR'}
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-slate-200">
          {scopedDprs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No Daily Progress Reports recorded for this project scope yet.
            </div>
          ) : (
            scopedDprs.map((dpr) => {
              const proj = workspace.projects.find((p) => p.id === dpr.projectId);
              const totalCrew = dpr.skilledLabourCount + dpr.unskilledLabourCount;
              return (
                <article key={dpr.id} className="p-6 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="max-w-2xl">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-900">
                        {dpr.reportDate}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-800">
                        {proj?.code} — {proj?.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{WEATHER_LABELS[dpr.weather]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{dpr.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-800 leading-relaxed">
                      {dpr.milestoneSummary}
                    </p>
                    <p className="mt-2 text-xs text-slate-500">
                      Logged by {dpr.loggedByName} · {formatISTDateTime(dpr.loggedAtIso)}
                    </p>
                  </div>

                  <dl className="grid grid-cols-3 gap-5 shrink-0 font-mono tabular-nums text-xs border-t lg:border-t-0 pt-3 lg:pt-0 border-slate-100">
                    <div>
                      <dt className="text-slate-500 font-sans">Workforce</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-slate-900">{totalCrew}</dd>
                      <dd className="text-slate-400">
                        {dpr.skilledLabourCount}S / {dpr.unskilledLabourCount}U
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-sans">Concrete</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-slate-900">
                        {dpr.concretePouredCum} m³
                      </dd>
                      <dd className="text-slate-400">RMC poured</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 font-sans">Steel / HSE</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-slate-900">
                        {dpr.steelConsumedMt} MT
                      </dd>
                      <dd
                        className={
                          dpr.safetyIncidentCount > 0 ? 'text-red-700 font-medium' : 'text-emerald-700'
                        }
                      >
                        {dpr.safetyIncidentCount} incidents
                      </dd>
                    </div>
                  </dl>
                </article>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
