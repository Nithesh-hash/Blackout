import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import {
  Activity,
  BookOpen,
  FileSpreadsheet,
  Layers,
  ShieldAlert,
  BarChart3,
  Users,
  Search,
} from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { ensureFacultyGradesSubmittedAttempts } from '../../services/sparkApi';
import {
  Classroom,
  ExamResult,
  PlatformSettings,
  QuestionBank,
  Quiz,
  QuizAttempt,
  QuizSession,
  SecurityIncident,
  UserProfile,
} from '../../types/models';
import { AppShell } from '../../components/layout/AppShell';
import { StatCard } from '../../components/ui/EmptyState';
import { Card, Badge } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/Toast';
import { QuestionBankPanel } from '../../components/faculty/QuestionBankPanel';
import { QuizBuilderPanel } from '../../components/faculty/QuizBuilderPanel';
import { LiveSessionMonitorPanel } from '../../components/faculty/LiveSessionMonitorPanel';
import { IncidentsAndResultsPanel } from '../../components/faculty/IncidentsAndResultsPanel';

export const FacultyDashboard: React.FC = () => {
  const { profile } = useAuth();
  const { pushToast } = useToast();
  const [tab, setTab] = useState('overview');
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [students, setStudents] = useState<UserProfile[]>([]);
  const [banks, setBanks] = useState<QuestionBank[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [sessions, setSessions] = useState<QuizSession[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [incidents, setIncidents] = useState<SecurityIncident[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState('');

  // Manage classroom student roster modal
  const [rosterClass, setRosterClass] = useState<Classroom | null>(null);
  const [rosterIds, setRosterIds] = useState<Set<string>>(new Set());
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterSaving, setRosterSaving] = useState(false);

  useEffect(() => {
    if (!profile) return;
    const uid = profile.uid;
    const unsubs = [
      onSnapshot(
        query(collection(db, 'classrooms'), where('facultyIds', 'array-contains', uid)),
        (s) => setClassrooms(s.docs.map((d) => d.data() as Classroom))
      ),
      onSnapshot(query(collection(db, 'users'), where('role', '==', 'student')), (s) =>
        setStudents(s.docs.map((d) => d.data() as UserProfile))
      ),
      onSnapshot(
        query(collection(db, 'questionBanks'), where('facultyId', '==', uid)),
        (s) => setBanks(s.docs.map((d) => d.data() as QuestionBank))
      ),
      onSnapshot(query(collection(db, 'quizzes'), where('facultyId', '==', uid)), (s) =>
        setQuizzes(s.docs.map((d) => d.data() as Quiz))
      ),
      onSnapshot(
        query(
          collection(db, 'quizSessions'),
          where('facultyId', '==', uid),
          orderBy('createdAt', 'desc')
        ),
        (s) => {
          const list = s.docs.map((d) => d.data() as QuizSession);
          setSessions(list);
          if (!selectedSessionId && list.length > 0) setSelectedSessionId(list[0].id);
        }
      ),
      onSnapshot(query(collection(db, 'quizAttempts'), where('facultyId', '==', uid)), (s) => {
        const list = s.docs.map((d) => d.data() as QuizAttempt);
        setAttempts(list);
        void ensureFacultyGradesSubmittedAttempts(list);
      }),
      onSnapshot(
        query(
          collection(db, 'incidents'),
          where('facultyId', '==', uid),
          orderBy('timestamp', 'desc')
        ),
        (s) => setIncidents(s.docs.map((d) => d.data() as SecurityIncident))
      ),
      onSnapshot(query(collection(db, 'results'), where('facultyId', '==', uid)), (s) =>
        setResults(s.docs.map((d) => d.data() as ExamResult))
      ),
      onSnapshot(doc(db, 'platformSettings', 'global'), (d) => {
        if (d.exists()) setSettings(d.data() as PlatformSettings);
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [profile]);

  const uniqueStudentIds = new Set(classrooms.flatMap((c) => c.studentIds || []));
  const activeSessions = sessions.filter((s) => s.status === 'active');
  const activeStudentAccounts = students.filter((s) => s.status === 'active');

  const handleSaveRoster = async () => {
    if (!rosterClass) return;
    setRosterSaving(true);
    try {
      const res = await api.enrollStudentsInClassroom({
        classroomId: rosterClass.id,
        studentIds: Array.from(rosterIds),
        mode: 'replace',
      });
      pushToast(`Enrolled ${res.totalEnrolled} students in ${rosterClass.code}.`, 'success');
      setRosterClass(null);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setRosterSaving(false);
    }
  };

  const navItems = [
    { id: 'overview', label: 'Overview', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'banks', label: 'Question Banks', icon: <BookOpen className="h-4 w-4" /> },
    { id: 'quizzes', label: 'Quizzes & Sets', icon: <Layers className="h-4 w-4" /> },
    { id: 'live', label: 'Live Monitor & QR', icon: <Activity className="h-4 w-4" /> },
    {
      id: 'incidents',
      label: `Incidents (${incidents.filter((i) => !i.reviewed).length})`,
      icon: <ShieldAlert className="h-4 w-4" />,
    },
    { id: 'results', label: 'Results & Export', icon: <FileSpreadsheet className="h-4 w-4" /> },
  ];

  const filteredRosterStudents = activeStudentAccounts.filter((s) => {
    const q = rosterSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.displayName.toLowerCase().includes(q) ||
      s.email.toLowerCase().includes(q) ||
      (s.registrationNumber || '').toLowerCase().includes(q)
    );
  });

  return (
    <AppShell
      title="BlackOut Faculty"
      subtitle="Examination Authoring, QR Presence & Live Supervision"
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
    >
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Assigned Classrooms" value={classrooms.length} />
            <StatCard label="Classroom Students" value={uniqueStudentIds.size} />
            <StatCard
              label="Active Sessions"
              value={activeSessions.length}
              tone={activeSessions.length > 0 ? 'success' : 'default'}
            />
            <StatCard
              label="Unreviewed Incidents"
              value={incidents.filter((i) => !i.reviewed).length}
              tone={incidents.some((i) => !i.reviewed) ? 'warning' : 'default'}
            />
          </div>

          <Card>
            <h3 className="mb-3 text-base font-semibold text-slate-900">Your Assigned Classrooms</h3>
            {classrooms.length === 0 ? (
              <p className="text-sm text-slate-500">
                No classrooms assigned yet. Ask an administrator to assign you to a classroom.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {classrooms.map((c) => (
                  <div key={c.id} className="flex flex-col justify-between rounded-lg border border-slate-200 p-4 space-y-3">
                    <div>
                      <div className="flex items-center justify-between">
                        <Badge tone="neutral" className="font-mono">
                          {c.code}
                        </Badge>
                        <span className="text-xs text-slate-500">
                          {c.studentIds?.length || 0} / {c.maxCapacity} students
                        </span>
                      </div>
                      <p className="mt-2 font-medium text-slate-900">Room {c.name}</p>
                      <p className="text-xs text-slate-500">
                        {[c.department, c.semester].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRosterClass(c);
                        setRosterIds(new Set(c.studentIds || []));
                        setRosterSearch('');
                      }}
                    >
                      <Users className="h-3.5 w-3.5" />
                      Select Classroom Students
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'banks' && <QuestionBankPanel classrooms={classrooms} banks={banks} />}

      {tab === 'quizzes' && (
        <QuizBuilderPanel
          classrooms={classrooms}
          banks={banks}
          quizzes={quizzes}
          students={students}
          settings={settings}
          onSessionPrepared={(sid) => {
            setSelectedSessionId(sid);
            setTab('live');
          }}
        />
      )}

      {tab === 'live' && (
        <LiveSessionMonitorPanel
          sessions={sessions}
          classrooms={classrooms}
          attempts={attempts}
          incidents={incidents}
          selectedSessionId={selectedSessionId}
          onSelectSession={setSelectedSessionId}
        />
      )}

      {(tab === 'incidents' || tab === 'results') && (
        <IncidentsAndResultsPanel
          mode={tab}
          quizzes={quizzes}
          incidents={incidents}
          results={results}
        />
      )}

      <Modal
        open={Boolean(rosterClass)}
        onClose={() => setRosterClass(null)}
        title={rosterClass ? `Enroll Students — ${rosterClass.code}` : ''}
        maxWidth="lg"
      >
        {rosterClass && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                <Input
                  className="pl-9"
                  placeholder="Search name, 24MIS0001, @vitstudent.ac.in..."
                  value={rosterSearch}
                  onChange={(e) => setRosterSearch(e.target.value)}
                />
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRosterIds(new Set(activeStudentAccounts.map((s) => s.uid)))}
              >
                Select All ({activeStudentAccounts.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setRosterIds(new Set())}
              >
                Clear
              </Button>
            </div>

            <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {filteredRosterStudents.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-500">
                  No registered student accounts match your search.
                </p>
              ) : (
                filteredRosterStudents.map((s) => {
                  const checked = rosterIds.has(s.uid);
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
                            const next = new Set(rosterIds);
                            if (checked) next.delete(s.uid);
                            else next.add(s.uid);
                            setRosterIds(next);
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
              <Button type="button" variant="outline" onClick={() => setRosterClass(null)}>
                Cancel
              </Button>
              <Button type="button" loading={rosterSaving} onClick={() => void handleSaveRoster()}>
                Save Classroom Students ({rosterIds.size})
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </AppShell>
  );
};
