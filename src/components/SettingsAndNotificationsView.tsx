import React, { useEffect, useState } from 'react';
import { Ban, Bell, BellRing, CheckCircle2, Lock, LogOut, Settings, UploadCloud } from 'lucide-react';
import {
  authFetch,
  changeLocalPassword,
  logoutLocalAccount,
  verifyLocalEmail,
} from '../lib/api-client';
import { registerFcmNotifications, useFirebase } from '../lib/firebase';
import {
  markNotificationsReadInFirestore,
  syncUserToFirestore,
  uploadFileToFirebaseStorage,
} from '../lib/firebase-sync';
import type { NotificationItem, UserProfile } from '../types/viber';
import { formatRelativeDate } from '../utils/format';

interface SettingsViewProps {
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onProfileUpdated: () => void;
}

interface BlockedUserRow {
  id: number;
  blockedUserId: number;
  reason: string;
  createdAt: string;
  blockedName: string;
  blockedUsername: string;
}

const COUNTRY_OPTIONS = [
  { code: 'US', label: 'United States (US)' },
  { code: 'ZW', label: 'Zimbabwe (ZW)' },
  { code: 'GB', label: 'United Kingdom (GB)' },
  { code: 'ZA', label: 'South Africa (ZA)' },
  { code: 'NG', label: 'Nigeria (NG)' },
  { code: 'KE', label: 'Kenya (KE)' },
  { code: 'CA', label: 'Canada (CA)' },
  { code: 'AU', label: 'Australia (AU)' },
  { code: 'DE', label: 'Germany (DE)' },
  { code: 'FR', label: 'France (FR)' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  onRequireAuth,
  onProfileUpdated,
}) => {
  const [displayName, setDisplayName] = useState(currentUser?.displayName || '');
  const [username, setUsername] = useState(currentUser?.username || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
  const [accountType, setAccountType] = useState(currentUser?.accountType || 'creator');
  const [country, setCountry] = useState(currentUser?.country || 'US');
  const [avatarUrl, setAvatarUrl] = useState(currentUser?.avatarUrl || '');
  const [coverUrl, setCoverUrl] = useState(currentUser?.coverUrl || '');
  const [payoutMethod, setPayoutMethod] = useState(currentUser?.payoutMethod || '');
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadBlocks = async () => {
    try {
      const res = await authFetch('/api/users/blocks');
      if (res.ok) {
        const d = (await res.json()) as { blocks?: BlockedUserRow[] };
        setBlockedUsers(d.blocks || []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (currentUser) {
      setDisplayName(currentUser.displayName);
      setUsername(currentUser.username);
      setBio(currentUser.bio);
      setAccountType(currentUser.accountType);
      setCountry(currentUser.country || 'US');
      setAvatarUrl(currentUser.avatarUrl);
      setCoverUrl(currentUser.coverUrl);
      setPayoutMethod(currentUser.payoutMethod);
      void loadBlocks();
    }
  }, [currentUser?.id]);

  if (!currentUser) {
    return (
      <div className="max-w-xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
        <Settings className="w-10 h-10 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white">Account Settings</h2>
        <p className="text-sm text-zinc-400 mt-2 mb-6">
          Sign in to customize your artist profile, country eligibility, cover imagery, and payout details.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-6 py-2.5 rounded-lg bg-red-600 text-sm font-semibold text-white cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const uploadImage = async (file: File, target: 'avatar' | 'cover') => {
    const fd = new FormData();
    fd.append('file', file);
    const [res, cloudUpload] = await Promise.all([
      authFetch('/api/upload/file', { method: 'POST', body: fd }),
      uploadFileToFirebaseStorage(file, target === 'avatar' ? 'avatars' : 'covers'),
    ]);
    const data = await res.json();
    if (res.ok) {
      const nextUrl = cloudUpload?.downloadUrl || data.url;
      if (target === 'avatar') setAvatarUrl(nextUrl);
      else setCoverUrl(nextUrl);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      const res = await authFetch('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          username,
          bio,
          accountType,
          country,
          avatarUrl,
          coverUrl,
          payoutMethod,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not update profile.');
      if (data.user) {
        void syncUserToFirestore(data.user).catch(() => undefined);
      }
      setMsg('Profile settings saved and synced to Cloud Firestore.');
      onProfileUpdated();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleUnblock = async (blockedUserId: number) => {
    const res = await authFetch(`/api/users/block/${blockedUserId}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setBlockedUsers((prev) => prev.filter((b) => b.blockedUserId !== blockedUserId));
      setMsg('User unblocked.');
    }
  };

  const handleResendVerify = async () => {
    setMsg('');
    setErr('');
    try {
      await verifyLocalEmail();
      setMsg('Email verified on your local account.');
      onProfileUpdated();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Could not verify email.');
    }
  };

  const handleSignOut = async () => {
    await logoutLocalAccount();
    onProfileUpdated();
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    setChangingPassword(true);
    try {
      const responseMsg = await changeLocalPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setMsg(responseMsg);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Failed to update password.');
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Profile & Account Settings</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Configure your artist identity, country eligibility, channel visuals, and safety controls.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="px-4 py-2 rounded-lg bg-[#191920] border border-white/12 text-xs font-semibold text-zinc-200 hover:text-white flex items-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      {!currentUser.emailVerified && (
        <div className="rounded-xl bg-[#141419] border border-amber-500/30 p-4 flex items-center justify-between gap-4 text-xs">
          <span className="text-amber-200">
            Email verification pending for <strong>{currentUser.email}</strong>.
          </span>
          <button
            type="button"
            onClick={() => void handleResendVerify()}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold cursor-pointer whitespace-nowrap"
          >
            Verify Email
          </button>
        </div>
      )}

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
          {err}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block p-4 rounded-xl border border-dashed border-white/15 bg-[#09090c] cursor-pointer">
            <span className="text-xs font-semibold text-zinc-300 block mb-2">
              Profile Picture
            </span>
            <div className="flex items-center gap-3">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt="Avatar preview"
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-full object-cover"
                />
              ) : (
                <UploadCloud className="w-6 h-6 text-zinc-400" />
              )}
              <span className="text-xs text-zinc-400">Upload square avatar</span>
            </div>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadImage(f, 'avatar');
              }}
              className="hidden"
            />
          </label>

          <label className="block p-4 rounded-xl border border-dashed border-white/15 bg-[#09090c] cursor-pointer">
            <span className="text-xs font-semibold text-zinc-300 block mb-2">
              Channel Cover Banner
            </span>
            <div className="flex items-center gap-3">
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt="Cover preview"
                  referrerPolicy="no-referrer"
                  className="w-20 h-12 rounded object-cover"
                />
              ) : (
                <UploadCloud className="w-6 h-6 text-zinc-400" />
              )}
              <span className="text-xs text-zinc-400">Upload 16:9 banner</span>
            </div>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadImage(f, 'cover');
              }}
              className="hidden"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Display Name
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Username Handle
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Profile Type
            </label>
            <select
              value={accountType}
              onChange={(e) =>
                setAccountType(e.target.value as 'listener' | 'artist' | 'creator')
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            >
              <option value="artist">Music Artist</option>
              <option value="creator">Video Creator</option>
              <option value="listener">Listener</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Country / Payout Region
            </label>
            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Preferred Payout Label
            </label>
            <input
              type="text"
              value={payoutMethod}
              onChange={(e) => setPayoutMethod(e.target.value)}
              placeholder="EcoCash / Bank Transfer / PayPal"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            Artist / Creator Bio
          </label>
          <textarea
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>

      {/* Blocked Users Safety Panel */}
      <div className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Ban className="w-4 h-4 text-red-500" />
          <h2 className="text-base font-bold text-white">Blocked Users ({blockedUsers.length})</h2>
        </div>
        {blockedUsers.length === 0 ? (
          <p className="text-xs text-zinc-500">
            You have not blocked any accounts from live chats or channels.
          </p>
        ) : (
          <div className="space-y-2">
            {blockedUsers.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between p-3 rounded-lg bg-[#09090c] border border-white/8 text-xs"
              >
                <div>
                  <p className="font-semibold text-white">
                    {b.blockedName} <span className="text-zinc-500">@{b.blockedUsername}</span>
                  </p>
                  <p className="text-zinc-500">
                    {b.reason} · {formatRelativeDate(b.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleUnblock(b.blockedUserId)}
                  className="px-3 py-1 rounded bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Security & Password Panel */}
      <form
        onSubmit={handlePasswordChange}
        className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-red-500" />
          <h2 className="text-base font-bold text-white">Security & Password</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Current Password
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              New Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={changingPassword || newPassword.length < 8}
            className="px-5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
          >
            {changingPassword ? 'Updating...' : 'Update Password'}
          </button>
        </div>
      </form>
    </div>
  );
};

interface NotificationsViewProps {
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
  onNotificationsRead: () => void;
  onOpenNotificationLink?: (linkRoute: string) => void;
}

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  currentUser,
  onRequireAuth,
  onNotificationsRead,
  onOpenNotificationLink,
}) => {
  const { firebaseUser } = useFirebase();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pushNotice, setPushNotice] = useState('');
  const [enablingPush, setEnablingPush] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/notifications');
      if (res.ok) {
        const data = await res.json();
        setItems(data.notifications || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser) void load();
    else setLoading(false);
  }, [currentUser?.id]);

  if (!currentUser) {
    return (
      <div className="max-w-xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
        <Bell className="w-10 h-10 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white">Notifications</h2>
        <p className="text-sm text-zinc-400 mt-2 mb-6">
          Sign in to receive alerts when creators upload, go live, fans comment, or payouts update.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-6 py-2.5 rounded-lg bg-red-600 text-sm font-semibold text-white cursor-pointer"
        >
          Sign In
        </button>
      </div>
    );
  }

  const handleMarkAllRead = async () => {
    await authFetch('/api/notifications/read', { method: 'POST' });
    void markNotificationsReadInFirestore().catch(() => undefined);
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    onNotificationsRead();
  };

  const handleEnablePush = async () => {
    setEnablingPush(true);
    setPushNotice('');
    try {
      const uid = firebaseUser?.uid || currentUser.uid;
      const result = await registerFcmNotifications(uid);
      setPushNotice(result.notice);
    } finally {
      setEnablingPush(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Notifications</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Live broadcasts, subscriptions, comments, distribution updates, and payouts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={enablingPush}
            onClick={() => void handleEnablePush()}
            className="px-3.5 py-2 rounded-lg bg-[#191920] border border-white/12 text-xs font-semibold text-zinc-200 hover:text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <BellRing className="w-3.5 h-3.5 text-red-400" />
            <span>{enablingPush ? 'Enabling...' : 'Enable Push Alerts'}</span>
          </button>
          {items.some((n) => !n.isRead) && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="px-4 py-2 rounded-lg bg-[#191920] border border-white/12 text-xs font-semibold text-white cursor-pointer"
            >
              Mark All Read
            </button>
          )}
        </div>
      </div>

      {pushNotice && (
        <div className="p-3 rounded-lg bg-[#141419] border border-white/12 text-xs text-zinc-200">
          {pushNotice}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-zinc-400">Loading notifications...</p>
      ) : (
        <div className="space-y-2.5">
          {items.map((n) => (
            <div
              key={n.id}
              onClick={() => {
                if (n.linkRoute && onOpenNotificationLink) {
                  onOpenNotificationLink(n.linkRoute);
                }
              }}
              className={`p-4 rounded-xl border transition-colors ${
                n.linkRoute && onOpenNotificationLink ? 'cursor-pointer hover:border-white/25' : ''
              } ${
                n.isRead
                  ? 'bg-[#111115] border-white/8'
                  : 'bg-[#161216] border-red-500/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-white">{n.title}</p>
                <span className="text-xs text-zinc-500">
                  {formatRelativeDate(n.createdAt)}
                </span>
              </div>
              <p className="text-xs text-zinc-300 mt-1">{n.message}</p>
            </div>
          ))}
          {items.length === 0 && (
            <div className="rounded-xl bg-[#111115] border border-white/10 p-10 text-center text-sm text-zinc-500">
              No notifications yet.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
