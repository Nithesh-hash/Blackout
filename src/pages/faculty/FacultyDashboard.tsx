import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import {
  Activity,
  BookOpen,
  FileSpreadsheet,
  Layers,
  ShieldAlert,
  BarChart3,
} from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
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
} from '../../types/models';
import { AppShell } from '../../components/layout/AppShell';
import { StatCard } from '../../components/ui/EmptyState';
import { Card, Badge } from '../../components/ui/Card';
import { QuestionBankPanel } from '../../components/faculty/QuestionBankPanel';
import { QuizBuilderPanel } from '../../components/faculty/QuizBuilderPanel';
import { LiveSessionMonitorPanel } from '../../components/faculty/LiveSessionMonitorPanel';
import { IncidentsAndResultsPanel } from '../../components/faculty/IncidentsAndResultsPanel';

export const FacultyDashboard: React.FC = () => {
  const { profile } = useAuth();
  const [tab, setTab] = useState('overview');
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [banks, setBanks] = useState<QuestionBank[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [sessions, setSessions] = useState<QuizSession[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [incidents, setIncidents] = useState<SecurityIncident[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState('');

  useEffect(() => {
    if (!profile) return;
    const uid = profile.uid;
    const unsubs = [
      onSnapshot(
        query(collection(db, 'classrooms'), where('facultyIds', 'array-contains', uid)),
        (s) => setClassrooms(s.docs.map((d) => d.data() as Classroom))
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

  const navItems = [
    { id: 'overview', label: 'Overview', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'banks', label: 'Question Banks', icon: <BookOpen className="h-4 w-4" /> },
    { id: 'quizzes', label: 'Quizzes & Sets', icon: <Layers className="h-4 w-4" /> },
    { id: 'live', label: 'Live Monitor & QR', icon: <Activity className="h-4 w-4" /> },
    { id: 'incidents', label: `Incidents (${incidents.filter((i) => !i.reviewed).length})`, icon: <ShieldAlert className="h-4 w-4" /> },
    { id: 'results', label: 'Results & Export', icon: <FileSpreadsheet className="h-4 w-4" /> },
  ];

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
            <StatCard label="Total Students" value={uniqueStudentIds.size} />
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
                No classrooms assigned yet. Contact an administrator.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {classrooms.map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="flex items-center justify-between">
                      <Badge tone="neutral" className="font-mono">
                        {c.code}
                      </Badge>
                      <span className="text-xs text-slate-500">
                        {c.studentIds?.length || 0} students
                      </span>
                    </div>
                    <p className="mt-2 font-medium text-slate-900">{c.name}</p>
                    <p className="text-xs text-slate-500">
                      {[c.department, c.semester].filter(Boolean).join(' · ')}
                    </p>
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
    </AppShell>
  );
};
