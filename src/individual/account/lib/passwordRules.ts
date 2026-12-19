/**
 * Rules for a new password, checked before anything is sent. The server
 * (Supabase Auth) applies its own, which win if they are stricter.
 */
/**
 * A message for the borrower, or null if the new password is acceptable.
 * `minLength` is the admin setting security.password_min_length.
 */
export function checkNewPassword(current: string, next: string, confirm: string, email: string, minLength = 10): string | null {
  const min = Math.max(8, minLength);
  if (!current) return "Enter your current password.";
  if (next.length < min) return `Your new password needs at least ${min} characters.`;
  if (next.length > 128) return "Your new password is too long (128 characters at most).";
  if (next === current) return "Your new password must be different from the current one.";
  if (next !== confirm) return "The two new passwords don't match.";
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && next.toLowerCase().includes(local)) return "Don't use your email address in your password.";
  if (/^(.)\1+$/.test(next) || /^(0123456789|1234567890|password|qwertyuiop)/i.test(next)) return "That password is too easy to guess.";
  return null;
}
