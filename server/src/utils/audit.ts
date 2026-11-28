import { db, FieldValue } from '../config/firebaseAdmin';
import { UserRole } from '../types/models';

export async function writeAuditLog(params: {
  actorId: string;
  actorRole: UserRole | 'system';
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  const ref = db.collection('auditLogs').doc();
  await ref.set({
    id: ref.id,
    actorId: params.actorId,
    actorRole: params.actorRole,
    actorEmail: params.actorEmail,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    details: params.details ?? {},
    timestamp: FieldValue.serverTimestamp(),
  });
}
