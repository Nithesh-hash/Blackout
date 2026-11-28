import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  AlertTriangle,
  Settings2,
  GraduationCap,
  BookOpenCheck,
  Shield,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isEmulatorMode, isFirebaseConfigured } from '../config/firebase';
import { api, getFriendlyErrorMessage } from '../services/api';
import { UserRole } from '../types/models';
import { isValidVitStudentEmail, parseRegistrationNumber } from '../utils/validation';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Field, Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

const PORTAL_META: Record<
  UserRole,
  { label: string; placeholder: string; hint: string; icon: React.ReactNode }
> = {
  student: {
    label: 'Student',
    placeholder: 'name@vitstudent.ac.in',
    hint: 'Use your @vitstudent.ac.in email and registration number (e.g. 24MIS0001).',
    icon: <GraduationCap className="h-4 w-4" />,
  },
  faculty: {
    label: 'Faculty',
    placeholder: 'faculty@institution.edu',
    hint: 'Sign in or register as faculty to manage question banks, QR sessions, and reports.',
    icon: <BookOpenCheck className="h-4 w-4" />,
  },
  admin: {
    label: 'Admin',
    placeholder: 'admin@institution.edu',
    hint: 'Sign in as administrator to manage classrooms, access status, and platform settings.',
    icon: <Shield className="h-4 w-4" />,
  },
};

export const LoginPage: React.FC = () => {
  const { firebaseUser, profile, loading, switchingPersona, authError, signIn, switchTestPersona } =
    useAuth();
  const { pushToast } = useToast();

  const [selectedPortal, setSelectedPortal] = useState<UserRole>('student');
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [department, setDepartment] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [adminExists, setAdminExists] = useState<boolean>(false);

  const [bootstrapOpen, setBootstrapOpen] = useState(false);
  const [bootName, setBootName] = useState('');
  const [bootEmail, setBootEmail] = useState('');
  const [bootPassword, setBootPassword] = useState('');
  const [bootLoading, setBootLoading] = useState(false);

  useEffect(() => {
    if (!isFirebaseConfigured || isEmulatorMode) return;
    void api
      .hasExistingAdmin()
      .then(setAdminExists)
      .catch(() => setAdminExists(false));
  }, []);

  useEffect(() => {
    if (selectedPortal === 'admin') {
      setAuthMode('signin');
    }
    setFormError(null);
  }, [selectedPortal]);

  if (isEmulatorMode && (loading || switchingPersona)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-900 border-t-transparent" />
          <p className="text-sm font-medium text-slate-700">Entering local test environment...</p>
        </div>
      </div>
    );
  }

  if (!loading && firebaseUser && profile) {
    const dest =
      profile.role === 'admin'
        ? '/admin'
        : profile.role === 'faculty'
          ? '/faculty'
          : '/student';
    return <Navigate to={dest} replace />;
  }

  const parsedReg = parseRegistrationNumber(registrationNumber);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (authMode === 'signin' || selectedPortal === 'admin') {
      if (!email.trim() || !password) {
        setFormError('Enter your email and password.');
        return;
      }
      if (selectedPortal === 'student' && !isValidVitStudentEmail(email)) {
        setFormError('Student email must end with @vitstudent.ac.in.');
        return;
      }
      setSubmitting(true);
      try {
        await signIn(email, password);
      } catch (err) {
        setFormError(getFriendlyErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Registration flow for Student or Faculty
    if (!displayName.trim()) {
      setFormError('Enter your full name.');
      return;
    }
    if (selectedPortal === 'student') {
      if (!isValidVitStudentEmail(email)) {
        setFormError('Student email must end with @vitstudent.ac.in.');
        return;
      }
      if (!parsedReg.valid) {
        setFormError(
          'Registration number must match format 24MIS0001 (2-digit year + 3-letter department + 4 digits).'
        );
        return;
      }
    } else if (!department.trim()) {
      setFormError('Enter your department.');
      return;
    }

    if (password.length < 8) {
      setFormError('Password must be at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      await api.registerAccount({
        role: selectedPortal,
        displayName,
        email,
        password,
        registrationNumber: selectedPortal === 'student' ? parsedReg.normalized : undefined,
        department: selectedPortal === 'faculty' ? department : parsedReg.department,
      });
      pushToast(`${PORTAL_META[selectedPortal].label} account registered.`, 'success');
    } catch (err) {
      setFormError(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBootLoading(true);
    try {
      await api.bootstrapFirstAdmin({
        displayName: bootName,
        email: bootEmail,
        password: bootPassword,
      });
      pushToast('Initial administrator created.', 'success');
      setAdminExists(true);
      setBootstrapOpen(false);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setBootLoading(false);
    }
  };

  const portal = PORTAL_META[selectedPortal];

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight text-slate-900">BlackOut</h1>
          <p className="mt-1 text-sm text-slate-500">
            Secure Mobile-First Classroom Examination Platform
          </p>
        </div>

        {!isFirebaseConfigured && (
          <Card className="border-amber-200 bg-amber-50">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div className="space-y-1 text-xs text-amber-900">
                <p className="font-semibold">Firebase configuration required</p>
                <p>
                  Copy <code className="rounded bg-amber-100 px-1">.env.example</code> to{' '}
                  <code className="rounded bg-amber-100 px-1">.env</code> and set your Firebase Web
                  App credentials.
                </p>
              </div>
            </div>
          </Card>
        )}

        {isEmulatorMode && (
          <Card className="border-amber-200 bg-amber-50">
            <p className="text-xs font-semibold text-amber-950">Quick Local Test Entry</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button size="sm" variant="outline" onClick={() => void switchTestPersona('admin')}>
                Enter as Admin
              </Button>
              <Button size="sm" variant="outline" onClick={() => void switchTestPersona('faculty')}>
                Enter as Faculty
              </Button>
              <Button size="sm" variant="outline" onClick={() => void switchTestPersona('student1')}>
                Enter as Student 1
              </Button>
              <Button size="sm" variant="outline" onClick={() => void switchTestPersona('student2')}>
                Enter as Student 2
              </Button>
            </div>
          </Card>
        )}

        <Card>
          {/* Role Portal Selector */}
          <div
            role="tablist"
            aria-label="Select portal"
            className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1"
          >
            {(['student', 'faculty', 'admin'] as UserRole[]).map((roleKey) => {
              const active = selectedPortal === roleKey;
              const meta = PORTAL_META[roleKey];
              return (
                <button
                  key={roleKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedPortal(roleKey)}
                  className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {meta.icon}
                  <span>{meta.label}</span>
                </button>
              );
            })}
          </div>

          {selectedPortal !== 'admin' && (
            <div className="mb-4 grid grid-cols-2 gap-2 border-b border-slate-100 pb-3">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setFormError(null);
                }}
                className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                  authMode === 'signin'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setFormError(null);
                }}
                className={`rounded-md py-1.5 text-xs font-medium transition-colors ${
                  authMode === 'register'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Register New {portal.label}
              </button>
            </div>
          )}

          <p className="mb-4 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {portal.hint}
          </p>

          <form onSubmit={handleSubmit} className="space-y-4">
            {authMode === 'register' && selectedPortal !== 'admin' && (
              <Field label="Full Name" htmlFor="reg-name">
                <Input
                  id="reg-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Enter your full name"
                  required
                />
              </Field>
            )}

            <Field
              label={`${portal.label} Email`}
              htmlFor="login-email"
              hint={
                selectedPortal === 'student'
                  ? 'Must end with @vitstudent.ac.in'
                  : undefined
              }
            >
              <Input
                id="login-email"
                type="email"
                autoComplete="email"
                placeholder={portal.placeholder}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>

            {authMode === 'register' && selectedPortal === 'student' && (
              <Field
                label="Registration Number"
                htmlFor="reg-number"
                hint={
                  parsedReg.valid
                    ? `Batch ${parsedReg.year} · Dept ${parsedReg.department} · No ${parsedReg.serial}`
                    : 'Format: 24MIS0001 (2 digits year + 3 letters dept + 4 digits)'
                }
              >
                <Input
                  id="reg-number"
                  value={registrationNumber}
                  onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
                  placeholder="24MIS0001"
                  maxLength={9}
                  className="font-mono uppercase"
                  required
                />
              </Field>
            )}

            {authMode === 'register' && selectedPortal === 'faculty' && (
              <Field label="Department" htmlFor="reg-dept">
                <Input
                  id="reg-dept"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g. SCOPE / MIS / CSE"
                  required
                />
              </Field>
            )}

            <Field
              label="Password"
              htmlFor="login-password"
              hint={authMode === 'register' ? 'Minimum 8 characters' : undefined}
            >
              <Input
                id="login-password"
                type="password"
                autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                minLength={authMode === 'register' ? 8 : undefined}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>

            {(formError || authError) && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {formError || authError}
              </div>
            )}

            <Button
              type="submit"
              className="w-full"
              size="lg"
              loading={submitting}
              disabled={!isFirebaseConfigured}
            >
              {authMode === 'register' && selectedPortal !== 'admin' ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  Register & Open {portal.label} Dashboard
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" />
                  Sign in to {portal.label} Dashboard
                </>
              )}
            </Button>
          </form>

          {selectedPortal === 'admin' && isFirebaseConfigured && !adminExists && (
            <div className="mt-5 border-t border-slate-100 pt-4 text-center">
              <button
                type="button"
                onClick={() => setBootstrapOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-950"
              >
                <Settings2 className="h-3.5 w-3.5" />
                First-time platform setup (Create First Admin)
              </button>
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={bootstrapOpen}
        onClose={() => setBootstrapOpen(false)}
        title="Initialize First Administrator"
        description="Available only once when zero administrator accounts exist."
      >
        <form onSubmit={handleBootstrapAdmin} className="space-y-4">
          <Field label="Full Name" htmlFor="boot-name">
            <Input
              id="boot-name"
              value={bootName}
              onChange={(e) => setBootName(e.target.value)}
              placeholder="Dr. System Administrator"
              required
            />
          </Field>
          <Field label="Admin Email" htmlFor="boot-email">
            <Input
              id="boot-email"
              type="email"
              value={bootEmail}
              onChange={(e) => setBootEmail(e.target.value)}
              placeholder="admin@institution.edu"
              required
            />
          </Field>
          <Field label="Password (min 8 chars)" htmlFor="boot-pass">
            <Input
              id="boot-pass"
              type="password"
              minLength={8}
              value={bootPassword}
              onChange={(e) => setBootPassword(e.target.value)}
              required
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setBootstrapOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={bootLoading}>
              Create Admin Account
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
