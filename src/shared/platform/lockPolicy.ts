/**
 * @module shared/platform/lockPolicy
 * When the native app locks itself. Pure functions so the policy is unit-tested
 * and auditable in one place; the UI that enforces it lives in app/AppLockGate.
 *
 * Policy (native app only; the web app is unchanged):
 *  - Cold start with a saved session: locked until the device owner is verified.
 *  - Back from the background after more than BACKGROUND_GRACE_MS: locked.
 *    The grace window covers the camera / file picker, which background the app.
 *  - No touch or key input for IDLE_TIMEOUT_MS while open: locked.
 *  - A fresh password sign-in is never locked (the user just proved identity).
 */
export const LOCK_POLICY: { backgroundGraceMs: number; idleTimeoutMs: number } = {
  backgroundGraceMs: 60_000,
  idleTimeoutMs:     15 * 60_000,
};

/**
 * Apply the timers set in the app admin site (security.app_idle_lock_minutes,
 * security.app_background_grace_seconds). Values outside the admin's own
 * bounds are ignored, so a bad value can never switch the lock off.
 */
export function applyLockSettings(idleMinutes: number, graceSeconds: number): void {
  if (Number.isInteger(idleMinutes) && idleMinutes >= 1 && idleMinutes <= 60) {
    LOCK_POLICY.idleTimeoutMs = idleMinutes * 60_000;
  }
  if (Number.isInteger(graceSeconds) && graceSeconds >= 0 && graceSeconds <= 600) {
    LOCK_POLICY.backgroundGraceMs = graceSeconds * 1000;
  }
}

/** True when the app was away long enough that it must lock on return. */
export function shouldLockOnResume(
  backgroundedAt: number | null,
  now: number,
  graceMs: number = LOCK_POLICY.backgroundGraceMs,
): boolean {
  return backgroundedAt !== null && now - backgroundedAt > graceMs;
}

/** True when the user has been inactive long enough that the app must lock. */
export function isIdleExpired(
  lastActivityAt: number,
  now: number,
  idleMs: number = LOCK_POLICY.idleTimeoutMs,
): boolean {
  return now - lastActivityAt >= idleMs;
}
