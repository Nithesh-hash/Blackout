import React, { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { LayoutDashboard, Users, School, ShieldAlert, FileText, Settings } from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import {
  AuditLog,
  Classroom,
  PlatformSettings,
  QuizSession,
  SecurityIncident,
  UserProfile,
} from '../../types/models';
import { AppShell } from '../../components/layout/AppShell';
import { UsersPanel } from '../../components/admin/UsersPanel';
import { ClassroomsPanel } from '../../components/admin/ClassroomsPanel';
import { PlatformOverviewPanel } from '../../components/admin/PlatformOverviewPanel';

export const AdminDashboard: React.FC = () => {
  const { profile } = useAuth();
  const [tab, setTab] = useState('overview');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [sessions, setSessions] = useState<QuizSession[]>([]);
  const [incidents, setIncidents] = useState<SecurityIncident[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);

  useEffect(() => {
    const unsubs = [
      onSnapshot(collection(db, 'users'), (s) =>
        setUsers(s.docs.map((d) => d.data() as UserProfile))
      ),
      onSnapshot(collection(db, 'classrooms'), (s) =>
        setClassrooms(s.docs.map((d) => d.data() as Classroom))
      ),
      onSnapshot(query(collection(db, 'quizSessions'), orderBy('createdAt', 'desc'), limit(50)), (s) =>
        setSessions(s.docs.map((d) => d.data() as QuizSession))
      ),
      onSnapshot(query(collection(db, 'incidents'), orderBy('timestamp', 'desc'), limit(100)), (s) =>
        setIncidents(s.docs.map((d) => d.data() as SecurityIncident))
      ),
      onSnapshot(query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(100)), (s) =>
        setAuditLogs(s.docs.map((d) => d.data() as AuditLog))
      ),
      onSnapshot(doc(db, 'platformSettings', 'global'), (d) => {
        if (d.exists()) setSettings(d.data() as PlatformSettings);
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const navItems = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    { id: 'users', label: 'Users', icon: <Users className="h-4 w-4" /> },
    { id: 'classrooms', label: 'Classrooms', icon: <School className="h-4 w-4" /> },
    { id: 'incidents', label: 'Incidents', icon: <ShieldAlert className="h-4 w-4" /> },
    { id: 'logs', label: 'Audit Logs', icon: <FileText className="h-4 w-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  return (
    <AppShell
      title="BlackOut Admin"
      subtitle="Institution Governance & Security Console"
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
    >
      {tab === 'users' && <UsersPanel users={users} currentAdminUid={profile?.uid || ''} />}
      {tab === 'classrooms' && <ClassroomsPanel classrooms={classrooms} users={users} />}
      {(tab === 'overview' || tab === 'incidents' || tab === 'logs' || tab === 'settings') && (
        <PlatformOverviewPanel
          users={users}
          classrooms={classrooms}
          sessions={sessions}
          incidents={incidents}
          auditLogs={auditLogs}
          settings={settings}
          section={tab}
        />
      )}
    </AppShell>
  );
};
