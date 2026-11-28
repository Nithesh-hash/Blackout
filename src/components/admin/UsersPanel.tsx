import React, { useMemo, useState } from 'react';
import { Search, Ban, CheckCircle2, Accessibility } from 'lucide-react';
import { UserProfile, UserRole } from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { useToast } from '../ui/Toast';
import { EmptyState } from '../ui/EmptyState';

interface UsersPanelProps {
  users: UserProfile[];
  currentAdminUid: string;
}

export const UsersPanel: React.FC<UsersPanelProps> = ({ users, currentAdminUid }) => {
  const { pushToast } = useToast();
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.registrationNumber || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q)
      );
    });
  }, [users, roleFilter, search]);

  const toggleStatus = async (u: UserProfile) => {
    const nextStatus = u.status === 'active' ? 'disabled' : 'active';
    try {
      await api.updateUserAccount({ uid: u.uid, status: nextStatus });
      pushToast(`Account ${nextStatus}.`, 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const toggleAccommodation = async (u: UserProfile) => {
    const next = !u.accessibilityAccommodation;
    try {
      await api.updateUserAccount({ uid: u.uid, accessibilityAccommodation: next });
      pushToast(
        next ? 'Accessibility accommodation enabled.' : 'Accessibility accommodation removed.',
        'success'
      );
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row">
          <div className="relative flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search name, email, reg no (e.g. 24MIS0001)..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            className="sm:w-40"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
            aria-label="Filter by role"
          >
            <option value="all">All Roles</option>
            <option value="admin">Admins</option>
            <option value="faculty">Faculty</option>
            <option value="student">Students</option>
          </Select>
        </div>

        <p className="text-xs text-slate-500">
          Faculty and Students self-register on the portal; Admin manages access status only.
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No matching users"
          description="Registered Faculty and Student accounts will appear here automatically."
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Reg No / Dept</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Access Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{u.displayName}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        tone={
                          u.role === 'admin'
                            ? 'info'
                            : u.role === 'faculty'
                              ? 'neutral'
                              : 'success'
                        }
                        className="capitalize"
                      >
                        {u.role}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {u.registrationNumber && (
                        <span className="font-mono font-medium text-slate-800">
                          {u.registrationNumber}
                        </span>
                      )}
                      {u.registrationNumber && u.department ? ' · ' : ''}
                      {u.department || (u.registrationNumber ? '' : '—')}
                      {u.accessibilityAccommodation && (
                        <span className="ml-2 inline-block rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                          Accommodation
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={u.status === 'active' ? 'success' : 'danger'} className="capitalize">
                        {u.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {u.role === 'student' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void toggleAccommodation(u)}
                            title="Toggle sensor accessibility accommodation"
                          >
                            <Accessibility className="h-3.5 w-3.5" />
                            {u.accessibilityAccommodation ? 'Remove Accomm.' : 'Grant Accomm.'}
                          </Button>
                        )}
                        {u.uid !== currentAdminUid && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void toggleStatus(u)}
                            className={u.status === 'active' ? 'text-rose-600' : 'text-emerald-700'}
                          >
                            {u.status === 'active' ? (
                              <>
                                <Ban className="h-3.5 w-3.5" />
                                Disable
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Enable
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};
