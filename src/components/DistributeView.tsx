import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Disc3,
  ExternalLink,
  Link2,
  Radio,
  UploadCloud,
} from 'lucide-react';
import { authFetch } from '../lib/api-client';
import { uploadFileToFirebaseStorage } from '../lib/firebase-sync';
import type {
  ConnectedAccount,
  MusicRelease,
  UserProfile,
} from '../types/viber';

interface DistributeViewProps {
  currentUser: UserProfile | null;
  onRequireAuth: () => void;
}

export const DistributeView: React.FC<DistributeViewProps> = ({
  currentUser,
  onRequireAuth,
}) => {
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [releases, setReleases] = useState<MusicRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'new' | 'releases' | 'accounts'>('new');

  // Account linking state
  const [handleInputs, setHandleInputs] = useState<Record<string, string>>({});
  const [accountMessage, setAccountMessage] = useState('');

  // Release form state
  const [songTitle, setSongTitle] = useState('');
  const [artistName, setArtistName] = useState(currentUser?.displayName || '');
  const [featuringArtists, setFeaturingArtists] = useState('');
  const [releaseDate, setReleaseDate] = useState(new Date().toISOString().slice(0, 10));
  const [genre, setGenre] = useState('Electronic');
  const [description, setDescription] = useState('');
  const [isrc, setIsrc] = useState('');
  const [upc, setUpc] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [audioFormat, setAudioFormat] = useState<'MP3' | 'WAV'>('WAV');
  const [audioFileName, setAudioFileName] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([
    'YouTube',
    'YouTube Music',
    'TikTok',
    'Facebook',
    'Instagram',
    'Spotify',
    'Apple Music',
    'Audiomack',
  ]);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');

  // Published URL attachment state
  const [targetUrls, setTargetUrls] = useState<Record<number, string>>({});

  const loadData = async () => {
    setLoading(true);
    try {
      const [accRes, relRes] = await Promise.all([
        authFetch('/api/distribution/accounts'),
        authFetch('/api/distribution/releases'),
      ]);
      if (accRes.ok) {
        const accData = await accRes.json();
        setAccounts(accData.accounts || []);
        const map: Record<string, string> = {};
        for (const a of accData.accounts || []) {
          map[a.platform] = a.accountHandle || '';
        }
        setHandleInputs(map);
      }
      if (relRes.ok) {
        const relData = await relRes.json();
        setReleases(relData.releases || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser) {
      loadData();
    } else {
      setLoading(false);
    }
  }, [currentUser?.id]);

  if (!currentUser) {
    return (
      <div className="max-w-2xl mx-auto rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
        <Radio className="w-10 h-10 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-bold text-white">VIBER Music Distribution</h2>
        <p className="text-sm text-zinc-400 mt-2 mb-6">
          Sign in to connect your official DSP accounts, upload MP3/WAV masters, and track release delivery across YouTube, Spotify, Apple Music, TikTok, Instagram, Facebook, and Audiomack.
        </p>
        <button
          type="button"
          onClick={onRequireAuth}
          className="px-6 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white cursor-pointer"
        >
          Sign In to Distribute
        </button>
      </div>
    );
  }

  const handleUploadAsset = async (file: File, kind: 'audio' | 'cover') => {
    setFormError('');
    if (kind === 'audio') setUploadingAudio(true);
    else setUploadingCover(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const [res, cloudUpload] = await Promise.all([
        authFetch('/api/upload/file', { method: 'POST', body: fd }),
        uploadFileToFirebaseStorage(file, kind === 'audio' ? 'music' : 'images'),
      ]);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed.');
      const resolvedUrl = cloudUpload?.downloadUrl || data.url;
      if (kind === 'audio') {
        setAudioUrl(resolvedUrl);
        setAudioFileName(data.originalName);
        setAudioFormat(data.format === 'WAV' ? 'WAV' : 'MP3');
      } else {
        setCoverUrl(resolvedUrl);
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      if (kind === 'audio') setUploadingAudio(false);
      else setUploadingCover(false);
    }
  };

  const handleToggleAccount = async (platform: string, connect: boolean) => {
    setAccountMessage('');
    const handle = handleInputs[platform] || '';
    const res = await authFetch('/api/distribution/accounts', {
      method: 'POST',
      body: JSON.stringify({
        platform,
        accountHandle: handle,
        isConnected: connect,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAccountMessage(data.error || 'Could not update connection.');
      return;
    }
    setAccountMessage(
      connect
        ? `Linked ${platform} account (${handle}).`
        : `Disconnected ${platform}.`,
    );
    await loadData();
  };

  const handleCreateRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setFormSuccess('');
    if (!audioUrl) {
      setFormError('Upload an MP3 or WAV master audio file before submitting.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authFetch('/api/distribution/releases', {
        method: 'POST',
        body: JSON.stringify({
          songTitle,
          artistName: artistName || currentUser.displayName,
          featuringArtists,
          releaseDate,
          genre,
          description,
          audioUrl,
          audioFormat,
          coverUrl,
          isrc,
          upc,
          platforms: selectedPlatforms,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed.');
      setFormSuccess(
        'Release saved and published to VIBER Music. External platform statuses reflect your real connected accounts and API availability.',
      );
      setSongTitle('');
      setDescription('');
      setAudioUrl('');
      setAudioFileName('');
      await loadData();
      setActiveTab('releases');
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveExternalUrl = async (targetId: number) => {
    const url = targetUrls[targetId]?.trim();
    if (!url) return;
    const res = await authFetch(`/api/distribution/targets/${targetId}`, {
      method: 'PATCH',
      body: JSON.stringify({ externalUrl: url }),
    });
    if (res.ok) {
      await loadData();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">
            Music Distribution Dashboard
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Deliver MP3/WAV releases to VIBER Music and track verified API submissions across DSPs.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#111115] border border-white/10">
          {[
            { id: 'new' as const, label: 'New Release' },
            { id: 'releases' as const, label: `Releases (${releases.length})` },
            { id: 'accounts' as const, label: 'Connected Platforms' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-red-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Transparency Banner */}
      <div className="rounded-xl bg-[#111115] border border-white/10 p-4 flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-zinc-300 leading-relaxed">
          <strong className="text-white">Honest Distribution Status Policy:</strong> VIBER only marks an external platform as <em>Published</em> when an authorized distributor API delivery completes or when you attach the verified live DSP release link. Platforms without connected accounts or configured server API keys remain marked as <em>Not Connected</em> or <em>Pending API Credentials</em>.
        </div>
      </div>

      {activeTab === 'new' && (
        <form
          onSubmit={handleCreateRelease}
          className="rounded-xl bg-[#111115] border border-white/10 p-6 space-y-6"
        >
          {formError && (
            <div className="p-3 rounded-lg bg-red-950/50 border border-red-500/30 text-sm text-red-200">
              {formError}
            </div>
          )}
          {formSuccess && (
            <div className="p-3 rounded-lg bg-emerald-950/50 border border-emerald-500/30 text-sm text-emerald-200">
              {formSuccess}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-2">
                Master Audio (MP3 or WAV)
              </label>
              <label className="flex flex-col items-center justify-center h-36 rounded-xl border border-dashed border-white/20 bg-[#09090c] hover:border-red-500 cursor-pointer px-4 text-center">
                <UploadCloud className="w-6 h-6 text-zinc-400 mb-2" />
                <span className="text-xs font-medium text-white">
                  {uploadingAudio
                    ? 'Uploading master audio...'
                    : audioFileName || 'Upload MP3 or WAV master'}
                </span>
                <span className="text-[11px] text-zinc-500 mt-1">
                  24-bit WAV or 320kbps MP3 recommended
                </span>
                <input
                  type="file"
                  accept=".mp3,.wav,audio/mpeg,audio/wav"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadAsset(f, 'audio');
                  }}
                  className="hidden"
                />
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-2">
                Album / Single Cover Art (1:1)
              </label>
              <label className="flex flex-col items-center justify-center h-36 rounded-xl border border-dashed border-white/20 bg-[#09090c] hover:border-red-500 cursor-pointer px-4 text-center overflow-hidden">
                {coverUrl ? (
                  <img
                    src={coverUrl}
                    alt="Cover art preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <>
                    <Disc3 className="w-6 h-6 text-zinc-400 mb-2" />
                    <span className="text-xs font-medium text-white">
                      {uploadingCover ? 'Uploading cover...' : 'Upload Cover Artwork'}
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadAsset(f, 'cover');
                  }}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Song Title
              </label>
              <input
                type="text"
                required
                value={songTitle}
                onChange={(e) => setSongTitle(e.target.value)}
                placeholder="Midnight Pulse"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Primary Artist
              </label>
              <input
                type="text"
                required
                value={artistName}
                onChange={(e) => setArtistName(e.target.value)}
                placeholder="Kaelen Voss"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Featuring Artists
              </label>
              <input
                type="text"
                value={featuringArtists}
                onChange={(e) => setFeaturingArtists(e.target.value)}
                placeholder="Mira Solis"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Release Date
              </label>
              <input
                type="date"
                required
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Genre
              </label>
              <select
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
              >
                <option>Electronic</option>
                <option>Melodic Techno</option>
                <option>Ambient Soul</option>
                <option>Hip-Hop / Rap</option>
                <option>R&B / Soul</option>
                <option>Pop</option>
                <option>Rock / Alternative</option>
                <option>Afrobeats</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                ISRC (optional)
              </label>
              <input
                type="text"
                value={isrc}
                onChange={(e) => setIsrc(e.target.value)}
                placeholder="USRC17607839"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                UPC (optional)
              </label>
              <input
                type="text"
                value={upc}
                onChange={(e) => setUpc(e.target.value)}
                placeholder="198004512098"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Release Description & Credits
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Producer credits, mastering details, copyright holder..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#09090c] border border-white/12 text-sm text-white"
            />
          </div>

          <div>
            <p className="text-xs font-semibold text-zinc-300 mb-2.5">
              Target Distribution Platforms
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {accounts.map((acc) => {
                const checked = selectedPlatforms.includes(acc.platform);
                return (
                  <label
                    key={acc.platform}
                    className={`flex items-center justify-between p-3 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-white/5 border-red-500/60 text-white'
                        : 'bg-[#09090c] border-white/10 text-zinc-400'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedPlatforms((prev) =>
                            prev.includes(acc.platform)
                              ? prev.filter((p) => p !== acc.platform)
                              : [...prev, acc.platform],
                          )
                        }
                        className="accent-red-600"
                      />
                      <span className="text-xs font-medium truncate">{acc.platform}</span>
                    </div>
                    <span
                      className={`text-[10px] ${
                        acc.isConnected ? 'text-emerald-400' : 'text-zinc-500'
                      }`}
                    >
                      {acc.isConnected ? 'Linked' : 'Unlinked'}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || uploadingAudio || uploadingCover}
              className="px-6 py-2.5 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Submitting Release...' : 'Submit Release'}
            </button>
          </div>
        </form>
      )}

      {activeTab === 'accounts' && (
        <div className="space-y-4">
          {accountMessage && (
            <div className="p-3 rounded-lg bg-[#141419] border border-white/15 text-xs text-zinc-200">
              {accountMessage}
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accounts.map((acc) => (
              <div
                key={acc.platform}
                className="rounded-xl bg-[#111115] border border-white/10 p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">{acc.platform}</h3>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {acc.providerName} ·{' '}
                      {acc.isEnabled === false
                        ? 'Disabled by Admin'
                        : acc.apiConfigured
                          ? 'Server API Ready'
                          : 'Distributor API Key Not Set'}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      acc.isConnected ? 'text-emerald-400' : 'text-zinc-500'
                    }`}
                  >
                    {acc.isConnected ? 'Connected' : 'Not Connected'}
                  </span>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={handleInputs[acc.platform] ?? ''}
                    onChange={(e) =>
                      setHandleInputs((prev) => ({
                        ...prev,
                        [acc.platform]: e.target.value,
                      }))
                    }
                    placeholder={`Official ${acc.platform} handle or Artist ID`}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#09090c] border border-white/12 text-xs text-white"
                  />
                  {acc.isConnected ? (
                    <button
                      type="button"
                      onClick={() => handleToggleAccount(acc.platform, false)}
                      className="px-3.5 py-2 rounded-lg bg-[#1b1b22] text-xs font-medium text-zinc-300 hover:text-white cursor-pointer whitespace-nowrap"
                    >
                      Disconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleToggleAccount(acc.platform, true)}
                      className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white cursor-pointer whitespace-nowrap flex items-center gap-1.5"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Connect</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'releases' && (
        <div className="space-y-4">
          {loading && <p className="text-sm text-zinc-400">Loading releases...</p>}
          {!loading && releases.length === 0 && (
            <div className="rounded-xl bg-[#111115] border border-white/10 p-10 text-center">
              <p className="text-base font-semibold text-white">No music releases yet</p>
              <p className="text-sm text-zinc-400 mt-1 mb-4">
                Submit your first MP3 or WAV release to track platform delivery status.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('new')}
                className="px-5 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white cursor-pointer"
              >
                Create Release
              </button>
            </div>
          )}

          {releases.map((rel) => (
            <div
              key={rel.id}
              className="rounded-xl bg-[#111115] border border-white/10 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <img
                    src={rel.coverUrl}
                    alt={rel.songTitle}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-lg object-cover border border-white/10"
                  />
                  <div>
                    <h3 className="text-lg font-bold text-white">{rel.songTitle}</h3>
                    <p className="text-xs text-zinc-400">
                      {rel.artistName}
                      {rel.featuringArtists ? ` feat. ${rel.featuringArtists}` : ''} ·{' '}
                      {rel.genre} · {rel.audioFormat} · Release {rel.releaseDate}
                    </p>
                    {(rel.isrc || rel.upc) && (
                      <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                        {rel.isrc ? `ISRC ${rel.isrc}` : ''}{' '}
                        {rel.upc ? `· UPC ${rel.upc}` : ''}
                      </p>
                    )}
                  </div>
                </div>
                <span className="text-xs font-medium text-zinc-300">
                  Status: <strong className="text-white">{rel.overallStatus.replace(/_/g, ' ')}</strong>
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/10 text-zinc-500">
                      <th className="py-2 pr-4 font-medium">Platform</th>
                      <th className="py-2 pr-4 font-medium">Delivery Status</th>
                      <th className="py-2 pr-4 font-medium">Details</th>
                      <th className="py-2 font-medium">Published Link</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {rel.targets.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2.5 pr-4 font-medium text-white whitespace-nowrap">
                          {t.platform}
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 font-medium ${
                              t.status === 'published'
                                ? 'text-emerald-400'
                                : t.status === 'in_review'
                                  ? 'text-amber-400'
                                  : 'text-zinc-400'
                            }`}
                          >
                            {t.status === 'published' && (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>{t.status.replace(/_/g, ' ')}</span>
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 text-zinc-400 max-w-sm">
                          {t.statusNote}
                        </td>
                        <td className="py-2.5">
                          {t.externalUrl ? (
                            <a
                              href={t.externalUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-red-400 hover:underline"
                            >
                              <span>Open release</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="url"
                                value={targetUrls[t.id] ?? ''}
                                onChange={(e) =>
                                  setTargetUrls((prev) => ({
                                    ...prev,
                                    [t.id]: e.target.value,
                                  }))
                                }
                                placeholder="https://..."
                                className="w-40 px-2 py-1 rounded bg-[#09090c] border border-white/10 text-[11px] text-white"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveExternalUrl(t.id)}
                                className="px-2 py-1 rounded bg-[#1b1b22] hover:bg-red-600 text-[11px] text-white cursor-pointer"
                              >
                                Attach
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
