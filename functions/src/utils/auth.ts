import { HttpsError, CallableRequest } from 'firebase-functions/v2/https';
import { db } from '../config/firebaseAdmin';
import { UserDoc, UserRole } from '../types/models';

export const ENFORCE_APP_CHECK = process.env.BLACKOUT_ENFORCE_APP_CHECK === 'true';

export interface AuthenticatedContext {
  uid: string;
  email: string;
  role: UserRole;
  userDoc: UserDoc;
}

/**
 * Verifies Firebase Auth token and authoritative Firestore user role/status.
 * Never trusts role claims sent in request payload.
 */
export async function requireRole(
  request: CallableRequest<unknown>,
  allowedRoles: UserRole[]
): Promise<AuthenticatedContext> {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Authentication is required.');
  }

  const uid = request.auth.uid;
  const userSnap = await db.collection('users').doc(uid).get();
  if (!userSnap.exists) {
    throw new HttpsError('permission-denied', 'User profile not found.');
  }

  const userDoc = userSnap.data() as UserDoc;
  if (userDoc.status !== 'active') {
    throw new HttpsError('permission-denied', 'Your account has been disabled by an administrator.');
  }

  if (!allowedRoles.includes(userDoc.role)) {
    throw new HttpsError(
      'permission-denied',
      `Access denied. Required role: ${allowedRoles.join(' or ')}.`
    );
  }

  return {
    uid,
    email: userDoc.email || request.auth.token.email || '',
    role: userDoc.role,
    userDoc,
  };
}
