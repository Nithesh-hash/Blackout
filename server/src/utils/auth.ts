import { Request } from 'express';
import { auth, db } from '../config/firebaseAdmin';
import { AppError } from './errors';
import { UserDoc, UserRole } from '../types/models';

export interface AuthenticatedContext {
  uid: string;
  email: string;
  role: UserRole;
  userDoc: UserDoc;
}

export async function verifyBearerToken(req: Request): Promise<{ uid: string; email?: string }> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    throw new AppError('unauthenticated', 'Authentication is required.');
  }
  const idToken = header.slice(7).trim();
  if (!idToken) {
    throw new AppError('unauthenticated', 'Missing authentication token.');
  }
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    return { uid: decoded.uid, email: decoded.email };
  } catch {
    throw new AppError('unauthenticated', 'Session expired or invalid token. Sign in again.');
  }
}

export async function requireRole(
  req: Request,
  allowedRoles: UserRole[]
): Promise<AuthenticatedContext> {
  const decoded = await verifyBearerToken(req);

  const userSnap = await db.collection('users').doc(decoded.uid).get();
  if (!userSnap.exists) {
    throw new AppError('permission-denied', 'User profile not found.');
  }

  const userDoc = userSnap.data() as UserDoc;
  if (userDoc.status !== 'active') {
    throw new AppError('permission-denied', 'Your account has been disabled by an administrator.');
  }

  if (!allowedRoles.includes(userDoc.role)) {
    throw new AppError(
      'permission-denied',
      `Access denied. Required role: ${allowedRoles.join(' or ')}.`
    );
  }

  return {
    uid: decoded.uid,
    email: userDoc.email || decoded.email || '',
    role: userDoc.role,
    userDoc,
  };
}
