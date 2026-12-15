import React, { useState } from 'react';
import { formatISTDateTime } from '../domain/finance.ts';
import { ROLE_LABELS, authorizeAction } from '../domain/rbac.ts';
import type { AuditLog, WorkspacePayload } from '../domain/types.ts';

interface AuditSectionProps {
  workspace: WorkspacePayload;
  selectedProjectId: string;
}

const ENTITY_FILTERS: Array<{ value: 'ALL' | AuditLog['entityType']; label: string }> = [
  { value: 'ALL', label: 'All Events' },
  { value: 'PAYMENT_REQUEST', label: 'Payments & GST' },
  { value: 'BUDGET_REVISION', label: 'Budget Revisions' },
  { value: 'VENDOR', label: 'Suppliers & Vendors' },
  { value: 'SITE_DPR', label: 'Site DPRs' },
  { value: 'PROJECT', label: 'Projects' },
  { value: 'EMPLOYEE', label: 'Access & Team' },
  { value: 'AUTH', label: 'Sign-Ins' },
];

export function AuditSection({ workspace, selectedProjectId }: AuditSectionProps) {
  const [entityFilter, setEntityFilter] = useState<'ALL' | AuditLog['entityType']>('ALL');
  const [query, setQuery] = useState('');

  const canViewAudit = authorizeAction({
    user: workspace.currentUser,
    action: 'VIEW_AUDIT_LOGS',
    targetCompanyId: workspace.company.id,
  });

  if (!canViewAudit.allowed) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-8 text-center">
        <h2 className="text-base font-semibold text-slate-900">Restricted Financial Audit Ledger</h2>
        <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto">{canViewAudit.reason}</p>
      </section>
    );
  }

  const filteredLogs = workspace.auditLogs.filter((log) => {
    if (selectedProjectId !== 'ALL' && log.projectId && log.projectId !== selectedProjectId) {
      return false;
    }
    if (entityFilter !== 'ALL' && log.entityType !== entityFilter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        log.summary.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md overflow-x-auto">
          {ENTITY_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setEntityFilter(f.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                entityFilter === f.value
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
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Filter audit logs by actor or summary"
          placeholder="Search actor or event..."
          className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-60 focus:outline-none focus:ring-2 focus:ring-amber-600"
        />
      </div>

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Immutable Financial & Governance Audit Log
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Append-only server ledger recorded in Asia/Kolkata (IST) for {workspace.company.name}.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                <th className="py-3 px-6">Timestamp (IST)</th>
                <th className="py-3 px-4">Actor & Role</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Traceable Event Summary</th>
                <th className="py-3 px-6 text-right">Origin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    No audit entries match the current filter.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 align-top">
                    <td className="py-3.5 px-6 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatISTDateTime(log.createdAtIso)}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{log.actorName}</div>
                      <div className="text-slate-500">{ROLE_LABELS[log.actorRole]}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 leading-relaxed max-w-xl">
                      {log.summary}
                    </td>
                    <td className="py-3.5 px-6 text-right text-slate-500 whitespace-nowrap">
                      {log.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
