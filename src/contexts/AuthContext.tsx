import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  User as FirebaseUser,
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db, isEmulatorMode, isFirebaseConfigured } from '../config/firebase';
import { api, getFriendlyErrorMessage } from '../services/api';
import { UserProfile } from '../types/models';

export type TestPersonaKey = 'admin' | 'faculty' | 'student1' | 'student2';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  loading: boolean;
  authError: string | null;
  switchingPersona: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  switchTestPersona: (personaKey: TestPersonaKey) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue>({
  firebaseUser: null,
  profile: null,
  loading: true,
  authError: null,
  switchingPersona: false,
  signIn: async () => {},
  signOut: async () => {},
  switchTestPersona: async () => null,
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [switchingPersona, setSwitchingPersona] = useState(false);
  const autoBootstrappedRef = useRef(false);

  const switchTestPersona = useCallback(async (personaKey: TestPersonaKey) => {
    if (!isEmulatorMode || !auth) return null;
    setSwitchingPersona(true);
    setAuthError(null);
    try {
      const res = await api.devTestSession({ personaKey });
      await signInWithCustomToken(auth, res.customToken);
      return res.role;
    } catch (err) {
      setAuthError(getFriendlyErrorMessage(err));
      setLoading(false);
      return null;
    } finally {
      setSwitchingPersona(false);
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth || !db) {
      setLoading(false);
      return;
    }

    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      if (!user) {
        setProfile(null);
        // In local emulator test mode, bypass the login wall automatically on initial load
        if (isEmulatorMode && !autoBootstrappedRef.current) {
          autoBootstrappedRef.current = true;
          void switchTestPersona('faculty');
          return;
        }
        setLoading(false);
        return;
      }

      setLoading(true);
      const userRef = doc(db, 'users', user.uid);
      unsubProfile = onSnapshot(
        userRef,
        (snap) => {
          if (!snap.exists()) {
            setProfile(null);
            setAuthError('User profile not provisioned. Contact an administrator.');
            setLoading(false);
            return;
          }
          const data = snap.data() as UserProfile;
          if (data.status === 'disabled') {
            setProfile(null);
            setAuthError('This account has been disabled by an administrator.');
            firebaseSignOut(auth).catch(() => {});
          } else {
            setProfile(data);
            setAuthError(null);
          }
          setLoading(false);
        },
        (err) => {
          setAuthError(err.message);
          setLoading(false);
        }
      );
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, [switchTestPersona]);

  const signIn = async (email: string, password: string) => {
    setAuthError(null);
    const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    try {
      await api.recordLoginActivity();
    } catch {
      if (!cred.user) throw new Error('Login failed.');
    }
  };

  const signOut = async () => {
    autoBootstrappedRef.current = true;
    if (auth) {
      await firebaseSignOut(auth);
    }
    setProfile(null);
    setFirebaseUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        authError,
        switchingPersona,
        signIn,
        signOut,
        switchTestPersona,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
