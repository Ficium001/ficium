/**
 * Rules for a new password, checked before anything is sent. The server
 * (Supabase Auth) applies its own, which win if they are stricter.
 */
const MIN_PASSWORD_LENGTH = 10;

/** A message for the borrower, or null if the new password is acceptable. */
export function checkNewPassword(current: string, next: string, confirm: string, email: string): string | null {
  if (!current) return "Enter your current password.";
  if (next.length < MIN_PASSWORD_LENGTH) return `Your new password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (next.length > 128) return "Your new password is too long (128 characters at most).";
  if (next === current) return "Your new password must be different from the current one.";
  if (next !== confirm) return "The two new passwords don't match.";
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && next.toLowerCase().includes(local)) return "Don't use your email address in your password.";
  if (/^(.)\1+$/.test(next) || /^(0123456789|1234567890|password|qwertyuiop)/i.test(next)) return "That password is too easy to guess.";
  return null;
}
