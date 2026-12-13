import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { auth, googleProvider } from './firebase';
import { syncUserToFirestore } from './firebase-sync';
import type { UserProfile } from '../types/viber.ts';

export class AuthApiError extends Error {
  status: number;
  needsPasswordSetup?: boolean;

  constructor(message: string, status: number, needsPasswordSetup?: boolean) {
    super(message);
    this.name = 'AuthApiError';
    this.status = status;
    this.needsPasswordSetup = needsPasswordSetup;
  }
}

function buildRequestInit(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  const isFormData =
    typeof FormData !== 'undefined' && init.body instanceof FormData;
  if (typeof init.body === 'string' && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return {
    ...init,
    credentials: 'include',
    headers,
  };
}

export async function authFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(input, buildRequestInit(init));
}

export async function optionalAuthFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(input, buildRequestInit(init));
}

async function parseAuthJson<T>(res: Response, fallbackError: string): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    needsPasswordSetup?: boolean;
  };
  if (!res.ok) {
    throw new AuthApiError(
      data.error || fallbackError,
      res.status,
      Boolean(data.needsPasswordSetup),
    );
  }
  return data;
}

export async function fetchSessionUser(): Promise<UserProfile | null> {
  try {
    const res = await optionalAuthFetch('/api/auth/me');
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as { user?: UserProfile };
    return data.user ?? null;
  } catch {
    return null;
  }
}

export async function exchangeFirebaseTokenForSession(
  idToken: string,
  extra?: {
    displayName?: string;
    username?: string;
    accountType?: 'listener' | 'artist' | 'creator';
    password?: string;
  },
): Promise<UserProfile> {
  const res = await authFetch('/api/auth/firebase-session', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ idToken, ...(extra || {}) }),
  });
  const data = await parseAuthJson<{ user: UserProfile }>(
    res,
    'Failed to link Firebase session.',
  );
  return data.user;
}

export async function signInWithFirebaseGoogle(): Promise<UserProfile> {
  const cred = await signInWithPopup(auth, googleProvider);
  const idToken = await cred.user.getIdToken();
  const user = await exchangeFirebaseTokenForSession(idToken, {
    displayName: cred.user.displayName || undefined,
  });
  void syncUserToFirestore(user).catch((err) => {
    console.warn('Firestore user sync deferred:', err);
  });
  return user;
}

export async function loginWithLocalAccount(
  email: string,
  password: string,
): Promise<UserProfile> {
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const idToken = await cred.user.getIdToken();
    const user = await exchangeFirebaseTokenForSession(idToken, {
      displayName: cred.user.displayName || undefined,
    });
    void syncUserToFirestore(user).catch((err) => {
      console.warn('Firestore user sync deferred:', err);
    });
    return user;
  } catch (fbErr: unknown) {
    const code = (fbErr as { code?: string })?.code || '';
    // Fall back to existing SQLite auth for preserved legacy accounts or if Email/Password isn't enabled in Console yet
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/user-not-found' ||
      code === 'auth/invalid-credential' ||
      code === 'auth/wrong-password' ||
      code === 'auth/invalid-login-credentials'
    ) {
      const res = await authFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      const data = await parseAuthJson<{ user: UserProfile }>(
        res,
        'Invalid email or password.',
      );
      // Best-effort auto-provision matching Firebase Email/Password user for seamless Firestore access
      if (code === 'auth/user-not-found' || code === 'auth/invalid-credential') {
        void createUserWithEmailAndPassword(auth, email.trim(), password)
          .then(async (newCred) => {
            if (data.user.displayName) {
              await updateProfile(newCred.user, { displayName: data.user.displayName }).catch(
                () => undefined,
              );
            }
            const idToken = await newCred.user.getIdToken();
            await exchangeFirebaseTokenForSession(idToken);
            await syncUserToFirestore(data.user);
          })
          .catch(() => undefined);
      }
      return data.user;
    }
    throw fbErr;
  }
}

export async function registerLocalAccount(params: {
  email: string;
  password: string;
  displayName: string;
  username?: string;
  accountType?: 'listener' | 'artist' | 'creator';
}): Promise<UserProfile> {
  try {
    const cred = await createUserWithEmailAndPassword(
      auth,
      params.email.trim(),
      params.password,
    );
    if (params.displayName.trim()) {
      await updateProfile(cred.user, {
        displayName: params.displayName.trim(),
      }).catch(() => undefined);
    }
    const idToken = await cred.user.getIdToken();
    const user = await exchangeFirebaseTokenForSession(idToken, {
      displayName: params.displayName,
      username: params.username,
      accountType: params.accountType,
      password: params.password,
    });
    void syncUserToFirestore(user).catch((err) => {
      console.warn('Firestore profile creation deferred:', err);
    });
    return user;
  } catch (fbErr: unknown) {
    const code = (fbErr as { code?: string })?.code || '';
    if (code === 'auth/operation-not-allowed') {
      const res = await authFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      const data = await parseAuthJson<{ user: UserProfile }>(
        res,
        'Failed to create account.',
      );
      return data.user;
    }
    if (code === 'auth/email-already-in-use') {
      throw new AuthApiError('An account with that email already exists.', 409);
    }
    if (code === 'auth/weak-password') {
      throw new AuthApiError('Password must be at least 6–8 characters long.', 400);
    }
    throw fbErr;
  }
}

export async function claimInitialAdminPassword(params: {
  email: string;
  password: string;
  passcode?: string;
}): Promise<UserProfile> {
  const res = await authFetch('/api/auth/claim-admin', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseAuthJson<{ user: UserProfile }>(
    res,
    'Failed to set initial password.',
  );
  return data.user;
}

export async function logoutLocalAccount(): Promise<void> {
  await Promise.allSettled([
    authFetch('/api/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
    signOut(auth),
  ]);
}

export async function changeLocalPassword(
  currentPassword: string,
  newPassword: string,
): Promise<string> {
  const res = await authFetch('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = await parseAuthJson<{ message?: string }>(
    res,
    'Failed to update password.',
  );
  return data.message || 'Password updated successfully.';
}

export async function verifyLocalEmail(): Promise<UserProfile> {
  const res = await authFetch('/api/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const data = await parseAuthJson<{ user: UserProfile }>(
    res,
    'Failed to verify email.',
  );
  return data.user;
}

export async function requestPasswordReset(email: string): Promise<string> {
  void sendPasswordResetEmail(auth, email.trim()).catch(() => undefined);
  const res = await authFetch('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  const data = await parseAuthJson<{ message?: string }>(
    res,
    'Could not process password reset request.',
  );
  return (
    data.message ||
    'If an account matches that email, a password reset email / request has been sent.'
  );
}

export async function confirmPasswordReset(
  token: string,
  newPassword: string,
): Promise<string> {
  const res = await authFetch('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
  const data = await parseAuthJson<{ message?: string }>(
    res,
    'Failed to reset password.',
  );
  return data.message || 'Password reset complete. You can now sign in.';
}
