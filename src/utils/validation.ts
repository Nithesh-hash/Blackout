export const VIT_STUDENT_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@vitstudent\.ac\.in$/i;
export const VIT_REG_NO_REGEX = /^(\d{2})([A-Z]{3})(\d{4})$/;

export function isValidVitStudentEmail(email: string): boolean {
  return VIT_STUDENT_EMAIL_REGEX.test(email.trim());
}

export function normalizeRegistrationNumber(raw: string): string {
  return raw.trim().toUpperCase();
}

export function parseRegistrationNumber(raw: string): {
  valid: boolean;
  normalized: string;
  year?: string;
  department?: string;
  serial?: string;
} {
  const normalized = normalizeRegistrationNumber(raw);
  const match = VIT_REG_NO_REGEX.exec(normalized);
  if (!match) {
    return { valid: false, normalized };
  }
  return {
    valid: true,
    normalized,
    year: `20${match[1]}`,
    department: match[2],
    serial: match[3],
  };
}
