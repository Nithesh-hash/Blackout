import React from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, LogOut, FlaskConical } from 'lucide-react';
import { TestPersonaKey, useAuth } from '../../contexts/AuthContext';
import { isEmulatorMode } from '../../config/firebase';
import { UserRole } from '../../types/models';
import { Badge } from '../ui/Card';
import { Button } from '../ui/Button';

export const DevRoleSwitcherBar: React.FC = () => {
  const { profile, switchingPersona, switchTestPersona } = useAuth();
  const navigate = useNavigate();

  if (!isEmulatorMode) return null;

  const personas: Array<{ key: TestPersonaKey; label: string; uid: string }> = [
    { key: 'admin', label: 'Admin', uid: 'test-admin-01' },
    { key: 'faculty', label: 'Faculty', uid: 'test-faculty-01' },
    { key: 'student1', label: 'Student 1', uid: 'test-student-01' },
    { key: 'student2', label: 'Student 2', uid: 'test-student-02' },
  ];

  const handleSwitch = async (key: TestPersonaKey) => {
    const role = await switchTestPersona(key);
    if (role === 'admin') navigate('/admin');
    else if (role === 'faculty') navigate('/faculty');
    else if (role === 'student') navigate('/student');
  };

  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          <FlaskConical className="h-3.5 w-3.5 text-amber-700" />
          <span>Local Test Mode (Login Bypassed)</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-amber-800">Switch Role:</span>
          {personas.map((p) => {
            const active = profile?.uid === p.uid;
            return (
              <button
                key={p.key}
                type="button"
                disabled={switchingPersona}
                onClick={() => void handleSwitch(p.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'border border-amber-300 bg-white text-slate-800 hover:bg-amber-100'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const ProtectedRoute: React.FC<{
  allowedRoles: UserRole[];
  children: React.ReactNode;
}> = ({ allowedRoles, children }) => {
  const { firebaseUser, profile, loading, switchingPersona } = useAuth();

  if (loading || switchingPersona) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-900 border-t-transparent" />
          <p className="text-sm text-slate-500">
            {isEmulatorMode ? 'Preparing local test session...' : 'Verifying session...'}
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !profile) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(profile.role)) {
    const fallback =
      profile.role === 'admin'
        ? '/admin'
        : profile.role === 'faculty'
          ? '/faculty'
          : '/student';
    return <Navigate to={fallback} replace />;
  }

  return <>{children}</>;
};

export const AppShell: React.FC<{
  title: string;
  subtitle?: string;
  navItems?: Array<{ id: string; label: string; icon?: React.ReactNode }>;
  activeTab?: string;
  onTabChange?: (id: string) => void;
  children: React.ReactNode;
}> = ({ title, subtitle, navItems, activeTab, onTabChange, children }) => {
  const { profile, signOut } = useAuth();
  const location = useLocation();

  return (
    <div className="min-h-screen bg-slate-50">
      <DevRoleSwitcherBar />
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold tracking-tight text-slate-900 sm:text-base">
                  {title}
                </span>
                {profile && (
                  <Badge tone="neutral" className="capitalize">
                    {profile.role}
                  </Badge>
                )}
              </div>
              {subtitle && <p className="hidden text-xs text-slate-500 sm:block">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-3">
            {profile?.role === 'admin' && (
              <div className="hidden items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 sm:flex">
                <Link
                  to="/admin"
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    location.pathname === '/admin'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Admin
                </Link>
                <Link
                  to="/faculty"
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    location.pathname === '/faculty'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Faculty View
                </Link>
              </div>
            )}
            {profile && (
              <div className="hidden text-right sm:block">
                <p className="text-xs font-medium text-slate-900">{profile.displayName}</p>
                <p className="text-[11px] text-slate-500">
                  {profile.registrationNumber ? `${profile.registrationNumber} · ` : ''}
                  {profile.email}
                </p>
              </div>
            )}
            {!isEmulatorMode && (
              <Button variant="outline" size="sm" onClick={() => signOut()}>
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign out</span>
              </Button>
            )}
          </div>
        </div>

        {navItems && navItems.length > 0 && onTabChange && (
          <nav
            aria-label="Section navigation"
            className="mx-auto flex max-w-7xl gap-1 overflow-x-auto border-t border-slate-100 px-4 sm:px-6"
          >
            {navItems.map((item) => {
              const active = item.id === activeTab;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                    active
                      ? 'border-slate-900 text-slate-900'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
};
