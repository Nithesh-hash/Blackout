import { httpsCallable } from 'firebase/functions';
import { functions, isEmulatorMode } from '../config/firebase';
import { sparkApi } from './sparkApi';
import { UserRole } from '../types/models';

export function getFriendlyErrorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: string; message?: string };
    if (e.message) {
      return e.message
        .replace(/^FirebaseError:\s*/i, '')
        .replace(/^Firebase:\s*/i, '');
    }
  }
  return 'An unexpected error occurred. Please try again.';
}

export const api = {
  ...sparkApi,

  devTestSession: async (data: { personaKey: 'admin' | 'faculty' | 'student1' | 'student2' }) => {
    if (!isEmulatorMode || !functions) {
      throw new Error('Test session switcher is only available in local Firebase Emulator mode.');
    }
    const fn = httpsCallable<
      typeof data,
      { customToken: string; uid: string; role: UserRole; displayName: string }
    >(functions, 'devTestSession');
    const res = await fn(data);
    return res.data;
  },
};
