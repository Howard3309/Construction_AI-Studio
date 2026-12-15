import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { ROLE_LABELS, authorizeAction, hasCompanyWideProjectScope } from '../domain/rbac.ts';
import type { UserRole, WorkspacePayload } from '../domain/types.ts';
import { api } from '../lib/api.ts';

interface TeamSectionProps {
  workspace: WorkspacePayload;
  onRefresh: () => Promise<void>;
}

const ASSIGNABLE_ROLES: UserRole[] = [
  'PROJECT_MANAGER',
  'SITE_ENGINEER',
  'FINANCE_CONTROLLER',
  'AUDITOR',
  'COMPANY_ADMIN',
];

export function TeamSection({ workspace, onRefresh }: TeamSectionProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [designation, setDesignation] = useState('');
  const [role, setRole] = useState<UserRole>('PROJECT_MANAGER');
  const [assignedProjectIds, setAssignedProjectIds] = useState<string[]>(
    workspace.projects[0] ? [workspace.projects[0].id] : [],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canManageTeam = authorizeAction({
    user: workspace.currentUser,
    action: 'MANAGE_EMPLOYEES',
    targetCompanyId: workspace.company.id,
  }).allowed;

  const toggleProject = (pid: string) => {
    setAssignedProjectIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!hasCompanyWideProjectScope(role) && assignedProjectIds.length === 0) {
      setFormError('Assign at least one project for project-scoped roles.');
      return;
    }
    setSubmitting(true);
    try {
      await api.createEmployee({
        fullName,
        email,
        password,
        designation,
        role,
        assignedProjectIds: hasCompanyWideProjectScope(role)
          ? workspace.projects.map((p) => p.id)
          : assignedProjectIds,
      });
      await onRefresh();
      setShowAddForm(false);
      setFullName('');
      setEmail('');
      setPassword('');
      setDesignation('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to onboard employee.');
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
              Company Employees & Project-Scoped Access
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Each employee holds an individual login scoped strictly to {workspace.company.name}.
            </p>
          </div>
          {canManageTeam && (
            <button
              type="button"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setFormError(null);
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              {showAddForm ? (
                <>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Close Form</span>
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Onboard Employee</span>
                </>
              )}
            </button>
          )}
        </div>

        {showAddForm && canManageTeam && (
          <form
            onSubmit={handleSubmit}
            className="p-6 bg-slate-50 border-b border-slate-200 space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              {workspace.storageMode === 'FIRESTORE'
                ? 'Add Team Member & Assign Project Scope (Persistent Cloud Directory)'
                : 'Create Individual Employee Login (Server scrypt Password Hash)'}
            </h3>

            {formError && (
              <div
                role="alert"
                className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label htmlFor="emp-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Full Name
                </label>
                <input
                  id="emp-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Priya Gokhale"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="emp-email" className="block text-xs font-medium text-slate-700 mb-1">
                  Work Email
                </label>
                <input
                  id="emp-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="priya.gokhale@rajenterprises.in"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
              {workspace.storageMode !== 'FIRESTORE' && (
                <div>
                  <label
                    htmlFor="emp-password"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Initial Password (min 8 chars)
                  </label>
                  <input
                    id="emp-password"
                    type="password"
                    minLength={8}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                  />
                </div>
              )}
              <div>
                <label htmlFor="emp-desig" className="block text-xs font-medium text-slate-700 mb-1">
                  Designation
                </label>
                <input
                  id="emp-desig"
                  required
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="Quantity Surveyor — Pune"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="emp-role" className="block text-xs font-medium text-slate-700 mb-1">
                  RBAC Role
                </label>
                <select
                  id="emp-role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
                >
                  {ASSIGNABLE_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!hasCompanyWideProjectScope(role) && (
              <div>
                <p className="text-xs font-medium text-slate-700 mb-2">
                  Assigned Project Scope (server restricts all queries to checked projects)
                </p>
                <div className="flex flex-wrap gap-3">
                  {workspace.projects.map((proj) => (
                    <label
                      key={proj.id}
                      className="inline-flex items-center gap-2 text-xs text-slate-800 bg-white border border-slate-300 rounded-md px-3 py-2 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={assignedProjectIds.includes(proj.id)}
                        onChange={() => toggleProject(proj.id)}
                        className="rounded border-slate-300 text-amber-700 focus:ring-amber-600"
                      />
                      <span className="font-mono">{proj.code}</span>
                      <span>{proj.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-[#0F172A] hover:bg-slate-800 disabled:opacity-50 rounded-md"
              >
                {submitting ? 'Creating Account...' : 'Create Employee Account'}
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                <th className="py-3 px-6">Employee</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Project Access Scope</th>
                <th className="py-3 px-4">Financial Authority</th>
                <th className="py-3 px-6 text-right">Origin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {workspace.employees.map((emp) => {
                const scopedNames = hasCompanyWideProjectScope(emp.role)
                  ? 'All tenant projects'
                  : workspace.projects
                      .filter((p) => emp.assignedProjectIds.includes(p.id))
                      .map((p) => p.code)
                      .join(', ') || 'None';

                const authorityText =
                  emp.role === 'COMPANY_ADMIN'
                    ? 'Approve payments & budgets (maker-checker) · Administer team'
                    : emp.role === 'FINANCE_CONTROLLER'
                      ? 'Approve payments & budgets (maker-checker) · Record UTRs'
                      : emp.role === 'PROJECT_MANAGER'
                        ? 'Submit RA bills & budget revisions · Log DPRs (no self-approval)'
                        : emp.role === 'SITE_ENGINEER'
                          ? 'Log site DPRs on assigned projects only'
                          : 'Read-only financial & audit log inspection';

                return (
                  <tr key={emp.id} className="hover:bg-slate-50">
                    <td className="py-3.5 px-6">
                      <div className="font-medium text-slate-900">
                        {emp.fullName}
                        {emp.id === workspace.currentUser.id && (
                          <span className="ml-2 text-xs font-normal text-amber-800">(You)</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 font-mono mt-0.5">
                        {emp.email} · {emp.designation}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-800 whitespace-nowrap">
                      {ROLE_LABELS[emp.role]}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 font-mono">{scopedNames}</td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 max-w-xs">{authorityText}</td>
                    <td className="py-3.5 px-6 text-right text-xs text-slate-500">
                      {emp.dataOrigin === 'LIVE' ? 'Live' : 'Demo'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
