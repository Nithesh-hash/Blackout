import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { auth, db, FieldValue, Timestamp } from '../config/firebaseAdmin';
import { requireRole, ENFORCE_APP_CHECK } from '../utils/auth';
import { writeAuditLog } from '../utils/audit';
import { UserRole, UserStatus } from '../types/models';

const callOpts = { enforceAppCheck: ENFORCE_APP_CHECK };

/**
 * One-time bootstrap for the first Administrator account.
 * Succeeds ONLY when zero admin users exist in Firestore and the bootstrap secret matches (or in emulator).
 */
export const bootstrapFirstAdmin = onCall(callOpts, async (request) => {
  const { email, password, displayName, bootstrapSecret } = (request.data || {}) as {
    email?: string;
    password?: string;
    displayName?: string;
    bootstrapSecret?: string;
  };

  const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true';
  const expectedSecret = process.env.BLACKOUT_BOOTSTRAP_SECRET;

  if (!isEmulator) {
    if (!expectedSecret || bootstrapSecret !== expectedSecret) {
      throw new HttpsError('permission-denied', 'Invalid bootstrap secret.');
    }
  }

  if (!email || !password || !displayName || password.length < 8) {
    throw new HttpsError(
      'invalid-argument',
      'Provide valid email, displayName, and password (at least 8 characters).'
    );
  }

  const existingAdmins = await db
    .collection('users')
    .where('role', '==', 'admin')
    .limit(1)
    .get();

  if (!existingAdmins.empty) {
    throw new HttpsError(
      'already-exists',
      'An administrator account already exists. Use an existing Admin to create more users.'
    );
  }

  const userRecord = await auth.createUser({
    email: email.trim().toLowerCase(),
    password,
    displayName: displayName.trim(),
  });

  await auth.setCustomUserClaims(userRecord.uid, { role: 'admin', status: 'active' });

  await db.collection('users').doc(userRecord.uid).set({
    uid: userRecord.uid,
    email: email.trim().toLowerCase(),
    displayName: displayName.trim(),
    role: 'admin',
    department: 'Administration',
    status: 'active',
    accessibilityAccommodation: false,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const settingsRef = db.collection('platformSettings').doc('global');
  const settingsSnap = await settingsRef.get();
  if (!settingsSnap.exists) {
    await settingsRef.set({
      defaultQrTtlSeconds: 120,
      defaultTiltTargetDeg: 25,
      defaultTiltToleranceDeg: 12,
      defaultHoldDurationMs: 1500,
      allowAccessibilityFallback: true,
      maxSessionDurationMinutes: 180,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: userRecord.uid,
    });
  }

  await writeAuditLog({
    actorId: userRecord.uid,
    actorRole: 'admin',
    actorEmail: email.trim().toLowerCase(),
    action: 'bootstrap_first_admin',
    targetType: 'user',
    targetId: userRecord.uid,
  });

  return { uid: userRecord.uid, role: 'admin' };
});

export const createUserAccount = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const {
    email,
    password,
    displayName,
    role,
    registrationNumber,
    department,
    accessibilityAccommodation,
  } = (request.data || {}) as {
    email?: string;
    password?: string;
    displayName?: string;
    role?: UserRole;
    registrationNumber?: string;
    department?: string;
    accessibilityAccommodation?: boolean;
  };

  if (!email || !password || !displayName || !role) {
    throw new HttpsError('invalid-argument', 'email, password, displayName, and role are required.');
  }
  if (!['admin', 'faculty', 'student'].includes(role)) {
    throw new HttpsError('invalid-argument', 'Invalid role.');
  }
  if (password.length < 8) {
    throw new HttpsError('invalid-argument', 'Password must be at least 8 characters.');
  }
  if (role === 'student' && !registrationNumber?.trim()) {
    throw new HttpsError('invalid-argument', 'Registration number is required for students.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const userRecord = await auth.createUser({
    email: normalizedEmail,
    password,
    displayName: displayName.trim(),
  });

  await auth.setCustomUserClaims(userRecord.uid, { role, status: 'active' });

  await db.collection('users').doc(userRecord.uid).set({
    uid: userRecord.uid,
    email: normalizedEmail,
    displayName: displayName.trim(),
    role,
    registrationNumber: registrationNumber?.trim() || null,
    department: department?.trim() || '',
    status: 'active',
    accessibilityAccommodation: Boolean(accessibilityAccommodation),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: 'create_user',
    targetType: 'user',
    targetId: userRecord.uid,
    details: { role, email: normalizedEmail },
  });

  return { uid: userRecord.uid };
});

export const updateUserAccount = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const {
    uid,
    displayName,
    role,
    registrationNumber,
    department,
    status,
    accessibilityAccommodation,
  } = (request.data || {}) as {
    uid?: string;
    displayName?: string;
    role?: UserRole;
    registrationNumber?: string;
    department?: string;
    status?: UserStatus;
    accessibilityAccommodation?: boolean;
  };

  if (!uid) {
    throw new HttpsError('invalid-argument', 'uid is required.');
  }

  const userRef = db.collection('users').doc(uid);
  const snap = await userRef.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'User not found.');
  }
  const existing = snap.data()!;
  const nextRole = role ?? existing.role;
  const nextStatus = status ?? existing.status;

  if (!['admin', 'faculty', 'student'].includes(nextRole)) {
    throw new HttpsError('invalid-argument', 'Invalid role.');
  }
  if (!['active', 'disabled'].includes(nextStatus)) {
    throw new HttpsError('invalid-argument', 'Invalid status.');
  }
  if (uid === actor.uid && nextStatus === 'disabled') {
    throw new HttpsError('failed-precondition', 'You cannot disable your own admin account.');
  }

  await auth.updateUser(uid, {
    displayName: displayName?.trim() || existing.displayName,
    disabled: nextStatus === 'disabled',
  });
  await auth.setCustomUserClaims(uid, { role: nextRole, status: nextStatus });

  if (nextStatus === 'disabled') {
    await auth.revokeRefreshTokens(uid);
  }

  await userRef.update({
    displayName: displayName?.trim() || existing.displayName,
    role: nextRole,
    registrationNumber:
      registrationNumber !== undefined ? registrationNumber.trim() || null : existing.registrationNumber ?? null,
    department: department !== undefined ? department.trim() : existing.department ?? '',
    status: nextStatus,
    accessibilityAccommodation:
      accessibilityAccommodation !== undefined
        ? Boolean(accessibilityAccommodation)
        : Boolean(existing.accessibilityAccommodation),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: 'update_user',
    targetType: 'user',
    targetId: uid,
    details: { nextRole, nextStatus },
  });

  return { uid, role: nextRole, status: nextStatus };
});

export const upsertClassroom = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const { id, name, code, department, semester, maxCapacity, status } = (request.data || {}) as {
    id?: string;
    name?: string;
    code?: string;
    department?: string;
    semester?: string;
    maxCapacity?: number;
    status?: 'active' | 'archived';
  };

  if (!name?.trim() || !code?.trim()) {
    throw new HttpsError('invalid-argument', 'Classroom name and code are required.');
  }

  const capacity = Number(maxCapacity ?? 80);
  if (!Number.isFinite(capacity) || capacity < 1 || capacity > 1000) {
    throw new HttpsError('invalid-argument', 'maxCapacity must be between 1 and 1000.');
  }

  const ref = id ? db.collection('classrooms').doc(id) : db.collection('classrooms').doc();
  const snap = await ref.get();

  if (snap.exists) {
    await ref.update({
      name: name.trim(),
      code: code.trim().toUpperCase(),
      department: department?.trim() || '',
      semester: semester?.trim() || '',
      maxCapacity: capacity,
      status: status === 'archived' ? 'archived' : 'active',
      updatedAt: FieldValue.serverTimestamp(),
    });
  } else {
    await ref.set({
      id: ref.id,
      name: name.trim(),
      code: code.trim().toUpperCase(),
      department: department?.trim() || '',
      semester: semester?.trim() || '',
      facultyIds: [],
      studentIds: [],
      maxCapacity: capacity,
      status: 'active',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: snap.exists ? 'update_classroom' : 'create_classroom',
    targetType: 'classroom',
    targetId: ref.id,
    details: { code: code.trim().toUpperCase(), name: name.trim() },
  });

  return { id: ref.id };
});

export const assignFacultyToClassroom = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const { classroomId, facultyId, action } = (request.data || {}) as {
    classroomId?: string;
    facultyId?: string;
    action?: 'assign' | 'revoke';
  };

  if (!classroomId || !facultyId || !['assign', 'revoke'].includes(action || '')) {
    throw new HttpsError('invalid-argument', 'classroomId, facultyId, and action (assign|revoke) are required.');
  }

  const [classSnap, facultySnap] = await Promise.all([
    db.collection('classrooms').doc(classroomId).get(),
    db.collection('users').doc(facultyId).get(),
  ]);

  if (!classSnap.exists) throw new HttpsError('not-found', 'Classroom not found.');
  if (!facultySnap.exists || facultySnap.data()?.role !== 'faculty') {
    throw new HttpsError('invalid-argument', 'Target user must be an active faculty account.');
  }

  const assignmentId = `${classroomId}_${facultyId}`;
  const batch = db.batch();

  batch.update(classSnap.ref, {
    facultyIds:
      action === 'assign'
        ? FieldValue.arrayUnion(facultyId)
        : FieldValue.arrayRemove(facultyId),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.set(
    db.collection('facultyAssignments').doc(assignmentId),
    {
      id: assignmentId,
      classroomId,
      facultyId,
      assignedBy: actor.uid,
      status: action === 'assign' ? 'active' : 'revoked',
      assignedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: `faculty_${action}`,
    targetType: 'classroom',
    targetId: classroomId,
    details: { facultyId },
  });

  return { ok: true };
});

export const enrollStudentsInClassroom = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const { classroomId, studentIds, mode } = (request.data || {}) as {
    classroomId?: string;
    studentIds?: string[];
    mode?: 'add' | 'remove' | 'replace';
  };

  if (!classroomId || !Array.isArray(studentIds)) {
    throw new HttpsError('invalid-argument', 'classroomId and studentIds array are required.');
  }

  const classRef = db.collection('classrooms').doc(classroomId);
  const classSnap = await classRef.get();
  if (!classSnap.exists) throw new HttpsError('not-found', 'Classroom not found.');

  const classData = classSnap.data()!;
  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));

  // Validate all targets are students
  if (uniqueIds.length > 0 && mode !== 'remove') {
    const chunks: string[][] = [];
    for (let i = 0; i < uniqueIds.length; i += 10) {
      chunks.push(uniqueIds.slice(i, i + 10));
    }
    const validStudents = new Set<string>();
    for (const chunk of chunks) {
      const snap = await db
        .collection('users')
        .where('uid', 'in', chunk)
        .where('role', '==', 'student')
        .get();
      snap.forEach((doc) => validStudents.add(doc.id));
    }
    const invalid = uniqueIds.filter((id) => !validStudents.has(id));
    if (invalid.length > 0) {
      throw new HttpsError('invalid-argument', `Invalid student UIDs: ${invalid.join(', ')}`);
    }
  }

  const existing = (classData.studentIds as string[]) || [];
  let nextIds: string[];
  if (mode === 'replace') {
    nextIds = uniqueIds;
  } else if (mode === 'remove') {
    const toRemove = new Set(uniqueIds);
    nextIds = existing.filter((id) => !toRemove.has(id));
  } else {
    nextIds = Array.from(new Set([...existing, ...uniqueIds]));
  }

  if (nextIds.length > (classData.maxCapacity || 1000)) {
    throw new HttpsError(
      'failed-precondition',
      `Enrollment (${nextIds.length}) exceeds classroom capacity (${classData.maxCapacity}).`
    );
  }

  await classRef.update({
    studentIds: nextIds,
    updatedAt: FieldValue.serverTimestamp(),
  });

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: 'enroll_students',
    targetType: 'classroom',
    targetId: classroomId,
    details: { mode: mode || 'add', count: uniqueIds.length, totalEnrolled: nextIds.length },
  });

  return { totalEnrolled: nextIds.length };
});

export const updatePlatformSettings = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const payload = (request.data || {}) as Partial<{
    defaultQrTtlSeconds: number;
    defaultTiltTargetDeg: number;
    defaultTiltToleranceDeg: number;
    defaultHoldDurationMs: number;
    allowAccessibilityFallback: boolean;
    maxSessionDurationMinutes: number;
  }>;

  const qrTtl = Number(payload.defaultQrTtlSeconds ?? 120);
  const tiltTarget = Number(payload.defaultTiltTargetDeg ?? 25);
  const tiltTol = Number(payload.defaultTiltToleranceDeg ?? 12);
  const holdMs = Number(payload.defaultHoldDurationMs ?? 1500);
  const maxDur = Number(payload.maxSessionDurationMinutes ?? 180);

  if (qrTtl < 20 || qrTtl > 3600) {
    throw new HttpsError('invalid-argument', 'QR TTL must be between 20 and 3600 seconds.');
  }
  if (tiltTarget < 5 || tiltTarget > 75 || tiltTol < 3 || tiltTol > 35) {
    throw new HttpsError('invalid-argument', 'Invalid tilt angle configuration.');
  }
  if (holdMs < 500 || holdMs > 10000) {
    throw new HttpsError('invalid-argument', 'Hold duration must be between 500ms and 10000ms.');
  }

  await db.collection('platformSettings').doc('global').set(
    {
      defaultQrTtlSeconds: qrTtl,
      defaultTiltTargetDeg: tiltTarget,
      defaultTiltToleranceDeg: tiltTol,
      defaultHoldDurationMs: holdMs,
      allowAccessibilityFallback: Boolean(payload.allowAccessibilityFallback ?? true),
      maxSessionDurationMinutes: Math.max(10, Math.min(480, maxDur)),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: actor.uid,
    },
    { merge: true }
  );

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: 'update_platform_settings',
    targetType: 'platformSettings',
    targetId: 'global',
    details: { qrTtl, tiltTarget, tiltTol, holdMs },
  });

  return { ok: true };
});

export const adminTerminateSession = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin']);
  const { sessionId, reason } = (request.data || {}) as { sessionId?: string; reason?: string };

  if (!sessionId) throw new HttpsError('invalid-argument', 'sessionId is required.');

  const sessionRef = db.collection('quizSessions').doc(sessionId);
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists) throw new HttpsError('not-found', 'Session not found.');

  await sessionRef.update({
    status: 'ended',
    endedAt: Timestamp.now(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Revoke any active QR tokens for this session
  const tokensSnap = await db
    .collection('qrTokens')
    .where('sessionId', '==', sessionId)
    .where('revoked', '==', false)
    .get();
  const batch = db.batch();
  tokensSnap.forEach((doc) => batch.update(doc.ref, { revoked: true }));

  // Mark unsubmitted attempts as terminated
  const openAttempts = await db
    .collection('quizAttempts')
    .where('sessionId', '==', sessionId)
    .where('status', 'in', ['verified', 'in_progress'])
    .get();
  openAttempts.forEach((doc) =>
    batch.update(doc.ref, {
      status: 'terminated',
      submittedAt: Timestamp.now(),
    })
  );
  await batch.commit();

  await writeAuditLog({
    actorId: actor.uid,
    actorRole: actor.role,
    actorEmail: actor.email,
    action: 'admin_terminate_session',
    targetType: 'quizSession',
    targetId: sessionId,
    details: { reason: reason || 'Administrative termination', affectedAttempts: openAttempts.size },
  });

  return { terminatedAttempts: openAttempts.size };
});
