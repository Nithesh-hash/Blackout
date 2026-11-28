import React, { useState } from 'react';
import { Plus, Users, UserCheck, Edit2 } from 'lucide-react';
import { Classroom, UserProfile } from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface ClassroomsPanelProps {
  classrooms: Classroom[];
  users: UserProfile[];
}

export const ClassroomsPanel: React.FC<ClassroomsPanelProps> = ({ classrooms, users }) => {
  const { pushToast } = useToast();
  const facultyUsers = users.filter((u) => u.role === 'faculty' && u.status === 'active');
  const studentUsers = users.filter((u) => u.role === 'student' && u.status === 'active');

  const [classModal, setClassModal] = useState(false);
  const [editing, setEditing] = useState<Classroom | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [department, setDepartment] = useState('');
  const [semester, setSemester] = useState('');
  const [maxCapacity, setMaxCapacity] = useState(70);
  const [saving, setSaving] = useState(false);

  const [rosterClassroom, setRosterClassroom] = useState<Classroom | null>(null);
  const [selectedFacultyId, setSelectedFacultyId] = useState('');
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set());
  const [rosterSaving, setRosterSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setCode('');
    setDepartment('');
    setSemester('Fall 2026');
    setMaxCapacity(70);
    setClassModal(true);
  };

  const openEdit = (c: Classroom) => {
    setEditing(c);
    setName(c.name);
    setCode(c.code);
    setDepartment(c.department);
    setSemester(c.semester);
    setMaxCapacity(c.maxCapacity);
    setClassModal(true);
  };

  const openRoster = (c: Classroom) => {
    setRosterClassroom(c);
    setSelectedFacultyId('');
    setSelectedStudents(new Set(c.studentIds || []));
  };

  const handleSaveClassroom = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.upsertClassroom({
        id: editing?.id,
        name,
        code,
        department,
        semester,
        maxCapacity: Number(maxCapacity),
        status: editing?.status || 'active',
      });
      pushToast(editing ? 'Classroom updated.' : 'Classroom created.', 'success');
      setClassModal(false);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleFacultyAction = async (facultyId: string, action: 'assign' | 'revoke') => {
    if (!rosterClassroom) return;
    setRosterSaving(true);
    try {
      await api.assignFacultyToClassroom({
        classroomId: rosterClassroom.id,
        facultyId,
        action,
      });
      pushToast(`Faculty ${action === 'assign' ? 'assigned' : 'removed'}.`, 'success');
      setSelectedFacultyId('');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setRosterSaving(false);
    }
  };

  const handleSaveStudentRoster = async () => {
    if (!rosterClassroom) return;
    setRosterSaving(true);
    try {
      const res = await api.enrollStudentsInClassroom({
        classroomId: rosterClassroom.id,
        studentIds: Array.from(selectedStudents),
        mode: 'replace',
      });
      pushToast(`Updated roster (${res.totalEnrolled} enrolled students).`, 'success');
      setRosterClassroom(null);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setRosterSaving(false);
    }
  };

  const userMap = new Map(users.map((u) => [u.uid, u]));
  const liveRoster = rosterClassroom
    ? classrooms.find((c) => c.id === rosterClassroom.id) || rosterClassroom
    : null;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Classrooms & Rosters</h2>
          <p className="text-xs text-slate-500">
            Create classrooms, assign faculty supervisors, and manage eligible student rosters.
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="h-4 w-4" />
          New Classroom
        </Button>
      </div>

      {classrooms.length === 0 ? (
        <EmptyState
          title="No classrooms created"
          description="Create a classroom first, then assign faculty and enroll students."
          action={<Button onClick={openCreate}>Create Classroom</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {classrooms.map((c) => (
            <Card key={c.id} className="flex flex-col justify-between space-y-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Badge tone="neutral" className="font-mono">
                      {c.code}
                    </Badge>
                    <h3 className="mt-2 text-base font-semibold text-slate-900">Room {c.name}</h3>
                    <p className="text-xs text-slate-500">
                      {[c.department, c.semester].filter(Boolean).join(' · ') || 'General'}
                    </p>
                  </div>
                  <Badge tone={c.status === 'active' ? 'success' : 'neutral'}>{c.status}</Badge>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-xs">
                  <div>
                    <span className="text-slate-500">Faculty</span>
                    <p className="font-semibold text-slate-900">{c.facultyIds?.length || 0}</p>
                  </div>
                  <div>
                    <span className="text-slate-500">Enrolled Students</span>
                    <p className="font-semibold text-slate-900">
                      {c.studentIds?.length || 0} / {c.maxCapacity}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex gap-2 border-t border-slate-100 pt-3">
                <Button variant="outline" size="sm" className="flex-1" onClick={() => openRoster(c)}>
                  <Users className="h-3.5 w-3.5" />
                  Faculty & Students
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openEdit(c)}>
                  <Edit2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={classModal}
        onClose={() => setClassModal(false)}
        title={editing ? 'Edit Classroom' : 'Create Classroom'}
      >
        <form onSubmit={handleSaveClassroom} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Course Code" htmlFor="c-code">
              <Input
                id="c-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ISWE401"
                className="font-mono uppercase"
                required
              />
            </Field>
            <Field label="Max Capacity" htmlFor="c-cap">
              <Input
                id="c-cap"
                type="number"
                min={1}
                max={1000}
                value={maxCapacity}
                onChange={(e) => setMaxCapacity(Number(e.target.value))}
                required
              />
            </Field>
          </div>
          <Field label="Room No." htmlFor="c-name">
            <Input
              id="c-name"
              value={name}
              onChange={(e) => setName(e.target.value.toUpperCase())}
              placeholder="SJTG14"
              className="font-mono uppercase"
              required
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Department" htmlFor="c-dept">
              <Input
                id="c-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Computer Science"
              />
            </Field>
            <Field label="Semester / Term" htmlFor="c-sem">
              <Input
                id="c-sem"
                value={semester}
                onChange={(e) => setSemester(e.target.value)}
                placeholder="Fall 2026"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setClassModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Classroom
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(liveRoster)}
        onClose={() => setRosterClassroom(null)}
        title={liveRoster ? `Manage ${liveRoster.code} Roster` : ''}
        maxWidth="lg"
      >
        {liveRoster && (
          <div className="space-y-6">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Assigned Faculty</h3>
              <div className="flex flex-wrap gap-2">
                {(liveRoster.facultyIds || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No faculty assigned yet.</p>
                ) : (
                  liveRoster.facultyIds.map((fid) => {
                    const f = userMap.get(fid);
                    return (
                      <span
                        key={fid}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                      >
                        <UserCheck className="h-3.5 w-3.5 text-slate-600" />
                        <span>{f ? f.displayName : fid}</span>
                        <button
                          type="button"
                          onClick={() => handleFacultyAction(fid, 'revoke')}
                          className="text-rose-600 hover:underline"
                          disabled={rosterSaving}
                        >
                          Remove
                        </button>
                      </span>
                    );
                  })
                )}
              </div>

              <div className="flex gap-2">
                <Select
                  value={selectedFacultyId}
                  onChange={(e) => setSelectedFacultyId(e.target.value)}
                >
                  <option value="">Select faculty to assign...</option>
                  {facultyUsers
                    .filter((f) => !(liveRoster.facultyIds || []).includes(f.uid))
                    .map((f) => (
                      <option key={f.uid} value={f.uid}>
                        {f.displayName} ({f.email})
                      </option>
                    ))}
                </Select>
                <Button
                  type="button"
                  disabled={!selectedFacultyId || rosterSaving}
                  onClick={() => handleFacultyAction(selectedFacultyId, 'assign')}
                >
                  Assign
                </Button>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Enrolled Students ({selectedStudents.size} / {liveRoster.maxCapacity})
                </h3>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedStudents(new Set(studentUsers.map((s) => s.uid)))}
                  >
                    Select All
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedStudents(new Set())}
                  >
                    Clear
                  </Button>
                </div>
              </div>

              <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {studentUsers.length === 0 ? (
                  <p className="p-3 text-center text-xs text-slate-500">
                    No active student accounts found yet. Students register on the login portal using their @vitstudent.ac.in email.
                  </p>
                ) : (
                  studentUsers.map((s) => {
                    const checked = selectedStudents.has(s.uid);
                    return (
                      <label
                        key={s.uid}
                        className="flex cursor-pointer items-center justify-between rounded-md px-3 py-2 text-sm hover:bg-slate-50"
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = new Set(selectedStudents);
                              if (checked) next.delete(s.uid);
                              else next.add(s.uid);
                              setSelectedStudents(next);
                            }}
                            className="h-4 w-4 rounded border-slate-300"
                          />
                          <div>
                            <p className="font-medium text-slate-900">{s.displayName}</p>
                            <p className="text-xs text-slate-500">{s.email}</p>
                          </div>
                        </div>
                        <span className="font-mono text-xs text-slate-600">
                          {s.registrationNumber || '—'}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRosterClassroom(null)}
                >
                  Cancel
                </Button>
                <Button type="button" loading={rosterSaving} onClick={handleSaveStudentRoster}>
                  Save Student Enrollment
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
