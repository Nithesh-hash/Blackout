import React, { useMemo, useState } from 'react';
import { UserPlus, Search, Edit2, Ban, CheckCircle2 } from 'lucide-react';
import { UserProfile, UserRole } from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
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
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [saving, setSaving] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('student');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [department, setDepartment] = useState('');
  const [accessibilityAccommodation, setAccessibilityAccommodation] = useState(false);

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

  const openCreate = () => {
    setEditingUser(null);
    setDisplayName('');
    setEmail('');
    setPassword('');
    setRole('student');
    setRegistrationNumber('');
    setDepartment('');
    setAccessibilityAccommodation(false);
    setModalOpen(true);
  };

  const openEdit = (u: UserProfile) => {
    setEditingUser(u);
    setDisplayName(u.displayName);
    setEmail(u.email);
    setPassword('');
    setRole(u.role);
    setRegistrationNumber(u.registrationNumber || '');
    setDepartment(u.department || '');
    setAccessibilityAccommodation(Boolean(u.accessibilityAccommodation));
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingUser) {
        await api.updateUserAccount({
          uid: editingUser.uid,
          displayName,
          role,
          registrationNumber: role === 'student' ? registrationNumber : undefined,
          department,
          accessibilityAccommodation,
        });
        pushToast('User account updated.', 'success');
      } else {
        await api.createUserAccount({
          email,
          password,
          displayName,
          role,
          registrationNumber: role === 'student' ? registrationNumber : undefined,
          department,
          accessibilityAccommodation,
        });
        pushToast(`${role} account created.`, 'success');
      }
      setModalOpen(false);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (u: UserProfile) => {
    const nextStatus = u.status === 'active' ? 'disabled' : 'active';
    try {
      await api.updateUserAccount({ uid: u.uid, status: nextStatus });
      pushToast(`Account ${nextStatus}.`, 'success');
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
              placeholder="Search name, email, reg no..."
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

        <Button onClick={openCreate}>
          <UserPlus className="h-4 w-4" />
          Provision User
        </Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No matching users"
          description="Provision faculty or student accounts using the button above."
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
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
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
                        <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>
                          <Edit2 className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        {u.uid !== currentAdminUid && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => toggleStatus(u)}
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

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingUser ? 'Edit User Account' : 'Provision New Account'}
        description="Roles and access permissions are enforced via Firebase custom claims and Firestore rules."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Full Name" htmlFor="u-name">
            <Input
              id="u-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </Field>

          {!editingUser && (
            <>
              <Field label="Email" htmlFor="u-email">
                <Input
                  id="u-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </Field>
              <Field label="Initial Password (min 8 chars)" htmlFor="u-pass">
                <Input
                  id="u-pass"
                  type="password"
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </Field>
            </>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Role" htmlFor="u-role">
              <Select
                id="u-role"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
              >
                <option value="student">Student</option>
                <option value="faculty">Faculty</option>
                <option value="admin">Admin</option>
              </Select>
            </Field>
            <Field label="Department" htmlFor="u-dept">
              <Input
                id="u-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Computer Science"
              />
            </Field>
          </div>

          {role === 'student' && (
            <Field label="Registration / Roll Number" htmlFor="u-reg">
              <Input
                id="u-reg"
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="CS2026-042"
                required
              />
            </Field>
          )}

          {role === 'student' && (
            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={accessibilityAccommodation}
                onChange={(e) => setAccessibilityAccommodation(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              <span>Grant sensor accessibility accommodation (allows fallback unlock mode)</span>
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editingUser ? 'Save Changes' : 'Create User'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
