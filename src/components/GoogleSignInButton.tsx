import React, { useCallback, useEffect, useRef, useState } from 'react';
import { fetchSessionUser, signInWithFirebaseGoogle } from '../lib/api-client';

interface GoogleSignInButtonProps {
  label?: string;
  disabled?: boolean;
  onSuccess: () => void;
  onError?: (message: string) => void;
}

interface GoogleUrlResponse {
  url?: string;
  error?: string;
  redirectUri?: string;
  configured?: boolean;
}

function isInsideIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const coarsePointer =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  return mobileUa || (coarsePointer && window.innerWidth <= 820);
}

function getCurrentReturnTo(): string {
  if (typeof window === 'undefined') return '/';
  const path = `${window.location.pathname}${window.location.search}`;
  return path.startsWith('/') && !path.startsWith('//') ? path : '/';
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  label = 'Continue with Google',
  disabled = false,
  onSuccess,
  onError,
}) => {
  const [connecting, setConnecting] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const preparedUrlRef = useRef<string | null>(null);
  const preparedAtRef = useRef<number>(0);
  const preparingRef = useRef<boolean>(false);

  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const prepareAuthUrl = useCallback(async (): Promise<GoogleUrlResponse> => {
    if (preparingRef.current) {
      return { url: preparedUrlRef.current || undefined };
    }
    preparingRef.current = true;
    try {
      const returnTo = encodeURIComponent(getCurrentReturnTo());
      const response = await fetch(`/api/auth/google/url?returnTo=${returnTo}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = (await response.json().catch(() => ({}))) as GoogleUrlResponse;
      if (response.ok && data.url) {
        preparedUrlRef.current = data.url;
        preparedAtRef.current = Date.now();
      } else {
        preparedUrlRef.current = null;
        preparedAtRef.current = 0;
      }
      return data;
    } catch {
      preparedUrlRef.current = null;
      preparedAtRef.current = 0;
      return {};
    } finally {
      preparingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void prepareAuthUrl();
  }, [prepareAuthUrl]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        void prepareAuthUrl();
        onSuccessRef.current();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        void prepareAuthUrl();
        onErrorRef.current?.(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Google sign-in failed.',
        );
      }
    };

    const checkSessionOnResume = async () => {
      if (!popupRef.current) return;
      if (document.visibilityState === 'hidden') return;
      if (popupRef.current.closed) {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        const user = await fetchSessionUser();
        void prepareAuthUrl();
        if (user) {
          onSuccessRef.current();
        }
      }
    };

    window.addEventListener('message', handleMessage);
    window.addEventListener('focus', checkSessionOnResume);
    document.addEventListener('visibilitychange', checkSessionOnResume);
    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('focus', checkSessionOnResume);
      document.removeEventListener('visibilitychange', checkSessionOnResume);
      stopPolling();
    };
  }, [prepareAuthUrl, stopPolling]);

  const startPopupWatcher = (popup: Window) => {
    popupRef.current = popup;
    stopPolling();
    pollTimerRef.current = window.setInterval(async () => {
      if (!popup.closed) return;
      stopPolling();
      popupRef.current = null;
      setConnecting(false);
      const user = await fetchSessionUser();
      void prepareAuthUrl();
      if (user) {
        onSuccessRef.current();
      }
    }, 450);
  };

  const launchServerGoogleFallback = (authUrl: string) => {
    const inIframe = isInsideIframe();
    if (!inIframe && isMobileDevice()) {
      window.location.assign(authUrl);
      return;
    }

    const width = Math.min(520, Math.max(340, window.outerWidth - 32));
    const height = Math.min(680, Math.max(520, window.outerHeight - 60));
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));

    const popup = window.open(
      authUrl,
      'viber_google_oauth',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
    );

    if (!popup) {
      if (!inIframe) {
        window.location.assign(authUrl);
        return;
      }
      setConnecting(false);
      onErrorRef.current?.(
        'Popup blocked. Please allow popups for this site to sign in with Google.',
      );
      return;
    }

    try {
      popup.focus();
    } catch {
      // Ignore cross-origin focus error
    }
    startPopupWatcher(popup);
  };

  const handleClick = async () => {
    if (connecting || disabled) return;
    onErrorRef.current?.('');
    setConnecting(true);

    try {
      await signInWithFirebaseGoogle();
      setConnecting(false);
      onSuccessRef.current();
      return;
    } catch (fbErr: unknown) {
      const code = (fbErr as { code?: string })?.code || '';
      const message = fbErr instanceof Error ? fbErr.message : 'Google sign-in failed.';

      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setConnecting(false);
        return;
      }

      // If Firebase Google provider throws unauthorized-domain or operation-not-allowed, try server OAuth fallback if configured
      const freshPrepared =
        preparedUrlRef.current && Date.now() - preparedAtRef.current < 8 * 60 * 1000
          ? preparedUrlRef.current
          : (await prepareAuthUrl()).url || null;

      if (
        freshPrepared &&
        (code === 'auth/operation-not-allowed' || code === 'auth/unauthorized-domain')
      ) {
        preparedUrlRef.current = null;
        preparedAtRef.current = 0;
        launchServerGoogleFallback(freshPrepared);
        return;
      }

      setConnecting(false);
      if (code === 'auth/popup-blocked') {
        onErrorRef.current?.(
          'Popup blocked by browser. Please allow popups for this site and tap Sign in with Google again.',
        );
      } else if (code === 'auth/unauthorized-domain') {
        onErrorRef.current?.(
          `Add "${window.location.hostname}" to Firebase Console > Authentication > Settings > Authorized domains.`,
        );
      } else {
        onErrorRef.current?.(message);
      }
    }
  };

  return (
    <button
      type="button"
      disabled={disabled || connecting}
      onClick={() => void handleClick()}
      className="w-full py-2.5 px-4 rounded-lg bg-white text-zinc-900 font-semibold text-sm hover:bg-zinc-200 active:bg-zinc-300 transition-colors flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer border border-white/15 touch-manipulation"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        className="w-4 h-4 shrink-0"
        aria-hidden="true"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{connecting ? 'Connecting to Google...' : label}</span>
    </button>
  );
};
