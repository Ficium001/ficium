/**
 * @module shared/lib/identityProof
 * Is someone proving who they are right now, with a password, a code or a link from their email?
 *
 * The phone app's lock (app/AppLockGate) opens by itself only for a sign-in that happens during such a check.
 * Any other session was saved on the phone, so its owner has to unlock it.
 */
let checks = 0;

export const isProvingIdentity = (): boolean => checks > 0;

export async function provingIdentity<T>(check: () => Promise<T>): Promise<T> {
  checks++;
  try {
    return await check();
  } finally {
    checks--;
  }
}
