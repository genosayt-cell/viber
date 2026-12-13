import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import {
  AuthApiError,
  claimInitialAdminPassword,
  confirmPasswordReset,
  loginWithLocalAccount,
  registerLocalAccount,
  requestPasswordReset,
} from '../lib/api-client';
import { GoogleSignInButton } from './GoogleSignInButton';

interface AuthModalProps {
  isOpen: boolean;
  allowRegistrations?: boolean;
  initialError?: string;
  onClose: () => void;
  onSuccess: () => void;
}

type AuthMode = 'signin' | 'register' | 'reset' | 'confirm_reset' | 'claim';

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  allowRegistrations = true,
  initialError = '',
  onClose,
  onSuccess,
}) => {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [accountType, setAccountType] = useState<'creator' | 'artist' | 'listener'>('creator');
  const [resetToken, setResetToken] = useState('');
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [info, setInfo] = useState('');

  React.useEffect(() => {
    if (isOpen && initialError) {
      setError(initialError);
    }
  }, [isOpen, initialError]);

  if (!isOpen) return null;

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setInfo('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      if (mode === 'reset') {
        const msg = await requestPasswordReset(email.trim());
        setInfo(msg);
      } else if (mode === 'confirm_reset') {
        const msg = await confirmPasswordReset(resetToken.trim(), password);
        setInfo(msg);
        setPassword('');
        setResetToken('');
        setMode('signin');
      } else if (mode === 'claim') {
        await claimInitialAdminPassword({
          email: email.trim(),
          password,
          passcode: passcode.trim() || undefined,
        });
        onSuccess();
        onClose();
      } else if (mode === 'register') {
        if (!allowRegistrations) {
          setError('New user registrations are currently paused by a platform administrator.');
          return;
        }
        await registerLocalAccount({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
          accountType,
        });
        onSuccess();
        onClose();
      } else {
        await loginWithLocalAccount(email.trim(), password);
        onSuccess();
        onClose();
      }
    } catch (err: unknown) {
      if (err instanceof AuthApiError && err.needsPasswordSetup) {
        setMode('claim');
        setInfo(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Authentication error.');
    } finally {
      setLoading(false);
    }
  };

  const titleByMode: Record<AuthMode, string> = {
    signin: 'Sign in to VIBER',
    register: 'Create VIBER account',
    reset: 'Request password reset',
    confirm_reset: 'Enter password reset token',
    claim: 'Set initial account password',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-xl bg-[#111115] border border-white/12 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              {titleByMode[mode]}
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Secured by Firebase Authentication & VIBER.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className="mb-4 flex items-start gap-2.5 p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>{info}</span>
          </div>
        )}

        {(mode === 'signin' || mode === 'register') && (
          <>
            <GoogleSignInButton
              label={mode === 'register' ? 'Sign up with Google' : 'Sign in with Google'}
              disabled={loading}
              onSuccess={() => {
                onSuccess();
                onClose();
              }}
              onError={(msg) => setError(msg)}
            />
            <div className="my-4 flex items-center gap-3 text-xs text-zinc-500">
              <div className="h-px flex-1 bg-white/10" />
              <span>or use email</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>
          </>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Artist or Creator Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Kaelen Voss"
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Account Role
                </label>
                <select
                  value={accountType}
                  onChange={(e) =>
                    setAccountType(e.target.value as 'creator' | 'artist' | 'listener')
                  }
                  className="w-full px-3 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white focus:outline-none focus:border-red-500"
                >
                  <option value="creator">Video Creator</option>
                  <option value="artist">Music Artist</option>
                  <option value="listener">Listener</option>
                </select>
              </div>
            </>
          )}

          {mode !== 'confirm_reset' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>
            </div>
          )}

          {mode === 'confirm_reset' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Reset Token
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  placeholder="Paste reset token"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500 font-mono"
                />
              </div>
            </div>
          )}

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                {mode === 'confirm_reset'
                  ? 'New Password (min 8 chars)'
                  : mode === 'claim'
                    ? 'Choose Password (min 8 chars)'
                    : 'Password'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={mode === 'signin' ? 1 : 8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>
            </div>
          )}

          {mode === 'claim' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Setup Passcode (only if configured on server)
              </label>
              <div className="relative">
                <ShieldCheck className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Optional admin passcode"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-500"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer"
          >
            {loading
              ? 'Processing...'
              : mode === 'signin'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : mode === 'claim'
                    ? 'Save Password & Sign In'
                    : mode === 'confirm_reset'
                      ? 'Apply New Password'
                      : 'Request Password Reset'}
          </button>
        </form>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          {mode === 'signin' ? (
            <>
              {allowRegistrations ? (
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="hover:text-white cursor-pointer"
                >
                  Create new account
                </button>
              ) : (
                <span className="text-zinc-500">Registrations paused</span>
              )}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => switchMode('claim')}
                  className="hover:text-white cursor-pointer"
                >
                  Set initial password
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('reset')}
                  className="hover:text-white cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
            </>
          ) : (
            <div className="flex w-full items-center justify-between">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="hover:text-white cursor-pointer"
              >
                Back to sign in
              </button>
              {mode === 'reset' && (
                <button
                  type="button"
                  onClick={() => switchMode('confirm_reset')}
                  className="hover:text-white cursor-pointer"
                >
                  Have a reset token?
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
