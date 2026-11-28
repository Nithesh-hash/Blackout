import crypto from 'crypto';

const getQrPepper = (): string => {
  return process.env.BLACKOUT_QR_PEPPER || 'blackout-dev-pepper-override-in-prod';
};

/**
 * Generates a cryptographically strong 256-bit URL-safe random token.
 */
export function generateSecureToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Computes a keyed SHA-256 hash of a raw QR token so raw tokens are never stored in Firestore.
 */
export function hashQrToken(rawToken: string): string {
  return crypto
    .createHmac('sha256', getQrPepper())
    .update(rawToken.trim())
    .digest('hex');
}

/**
 * Constant-time comparison between two hex digests.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Haversine distance in meters for optional soft GPS proximity checks.
 */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
