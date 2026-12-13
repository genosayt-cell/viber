import React, { createContext, useContext, useEffect, useState } from 'react';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export { firebaseConfig };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export type FirestoreConnectionStatus = 'checking' | 'connected' | 'offline' | 'error';

export async function testConnection(): Promise<{
  status: FirestoreConnectionStatus;
  error?: string;
}> {
  if (typeof window === 'undefined') {
    return { status: 'checking' };
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { status: 'connected' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { status: 'offline', error: message };
    }
    return { status: 'error', error: message };
  }
}

interface FirebaseContextValue {
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  connectionStatus: FirestoreConnectionStatus;
  connectionError: string | null;
  recheckConnection: () => Promise<FirestoreConnectionStatus>;
}

const FirebaseContext = createContext<FirebaseContextValue>({
  firebaseUser: null,
  authReady: false,
  connectionStatus: 'checking',
  connectionError: null,
  recheckConnection: async () => 'checking',
});

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState<FirestoreConnectionStatus>('checking');
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const recheckConnection = async (): Promise<FirestoreConnectionStatus> => {
    setConnectionStatus('checking');
    const result = await testConnection();
    setConnectionStatus(result.status);
    setConnectionError(result.error || null);
    return result.status;
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    void recheckConnection();
    return unsubscribe;
  }, []);

  return React.createElement(
    FirebaseContext.Provider,
    {
      value: {
        firebaseUser,
        authReady,
        connectionStatus,
        connectionError,
        recheckConnection,
      },
    },
    children,
  );
};

export function useFirebase(): FirebaseContextValue {
  return useContext(FirebaseContext);
}

export async function registerFcmNotifications(uid: string): Promise<{
  ok: boolean;
  token?: string;
  notice: string;
}> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      notice: 'Browser notifications are not supported in this environment.',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return {
      ok: false,
      notice: 'Firebase Cloud Messaging is not supported on this browser.',
    };
  }

  const permission = await window.Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      notice: 'Browser notification permission was not granted.',
    };
  }

  const vapidKey = (import.meta as unknown as { env?: Record<string, string> }).env?.[
    'VITE_FIREBASE_VAPID_KEY'
  ]?.trim();

  if (!vapidKey) {
    return {
      ok: true,
      notice:
        'Browser notification alerts enabled! Add VITE_FIREBASE_VAPID_KEY in Settings > Secrets for background Web Push delivery.',
    };
  }

  try {
    const messaging = getMessaging(app);
    const token = await getToken(messaging, { vapidKey });
    if (!token) {
      return {
        ok: false,
        notice: 'Could not obtain an FCM device token from this browser.',
      };
    }

    const tokenId = token.slice(0, 64).replace(/[^a-zA-Z0-9._-]/g, '_');
    const tokenPath = `users/${uid}/fcmTokens/${tokenId}`;
    try {
      await setDoc(doc(db, 'users', uid, 'fcmTokens', tokenId), {
        token: token.slice(0, 500),
        platform: navigator.userAgent.includes('Mobile') ? 'mobile_web' : 'desktop_web',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, tokenPath);
    }

    return {
      ok: true,
      token,
      notice: 'Push notifications enabled and device token synced to Firestore.',
    };
  } catch (error) {
    return {
      ok: false,
      notice:
        error instanceof Error
          ? error.message
          : 'Failed to register push notification token.',
    };
  }
}
