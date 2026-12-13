import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  getDocs,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { auth, db, handleFirestoreError, OperationType, storage } from './firebase';
import type {
  CommentItem,
  DirectMessage,
  MediaItem,
  NotificationItem,
  SiteConfig,
  UserProfile,
} from '../types/viber';

const clampStr = (val: unknown, max: number): string =>
  typeof val === 'string' ? val.trim().slice(0, max) : '';

const safeId = (val: string | number): string =>
  String(val).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 128);

const safeUrl = (val: unknown): string => {
  const s = clampStr(val, 1000);
  if (!s) return '';
  if (
    s.startsWith('https://') ||
    s.startsWith('http://localhost') ||
    s.startsWith('/api/stream/') ||
    s.startsWith('/src/assets/')
  ) {
    return s;
  }
  return '';
};

export function getActiveFirebaseUid(): string | null {
  return auth.currentUser?.uid ?? null;
}

function isBootstrappedAdmin(): boolean {
  const email = auth.currentUser?.email?.toLowerCase() ?? '';
  return email === 'genosayt@gmail.com' && Boolean(auth.currentUser?.emailVerified);
}

/**
 * Upload media, music, thumbnails, avatars or covers to Firebase Storage.
 * Returns null gracefully if user isn't Firebase-authenticated or Storage bucket rules
 * haven't been activated in Firebase Console yet so local upload fallback continues smoothly.
 */
export async function uploadFileToFirebaseStorage(
  file: File,
  folder: 'videos' | 'music' | 'images' | 'thumbnails' | 'avatars' | 'covers',
  onProgress?: (pct: number) => void,
): Promise<{ downloadUrl: string; storagePath: string } | null> {
  const uid = getActiveFirebaseUid();
  if (!uid) return null;

  const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'asset';
  const storagePath = `uploads/${folder}/${safeId(uid)}/${Date.now()}_${cleanName}`;
  const storageRef = ref(storage, storagePath);

  return new Promise((resolve) => {
    try {
      const task = uploadBytesResumable(storageRef, file, {
        contentType: file.type || 'application/octet-stream',
      });
      task.on(
        'state_changed',
        (snapshot) => {
          if (snapshot.totalBytes > 0 && onProgress) {
            onProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          }
        },
        (err) => {
          console.warn('Firebase Storage upload skipped/fallback:', err?.message || err);
          resolve(null);
        },
        async () => {
          try {
            const downloadUrl = await getDownloadURL(task.snapshot.ref);
            resolve({ downloadUrl, storagePath });
          } catch {
            resolve(null);
          }
        },
      );
    } catch {
      resolve(null);
    }
  });
}

export async function syncUserToFirestore(profile: UserProfile): Promise<void> {
  const activeUid = getActiveFirebaseUid();
  if (!activeUid) return;

  const targetUid =
    profile.uid && (activeUid === profile.uid || isBootstrappedAdmin())
      ? safeId(profile.uid)
      : safeId(activeUid);
  const canSetProtected = isBootstrappedAdmin();
  const accountType =
    profile.accountType === 'artist' ||
    profile.accountType === 'creator' ||
    profile.accountType === 'listener'
      ? profile.accountType
      : 'creator';

  const publicPath = `userProfiles/${targetUid}`;
  try {
    const publicRef = doc(db, 'userProfiles', targetUid);
    const existingPublic = await getDoc(publicRef);
    if (!existingPublic.exists()) {
      await setDoc(publicRef, {
        uid: targetUid,
        localUserId: Math.max(0, Number(profile.id) || 0),
        username: clampStr(profile.username || `creator_${targetUid.slice(0, 6)}`, 60),
        displayName: clampStr(profile.displayName || profile.username || 'Creator', 100),
        bio: clampStr(profile.bio, 600),
        avatarUrl: safeUrl(profile.avatarUrl),
        coverUrl: safeUrl(profile.coverUrl),
        accountType,
        isVerified: canSetProtected ? Boolean(profile.isVerified) : false,
        followersCount: Math.max(0, Number(profile.followersCount) || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (activeUid === targetUid || canSetProtected) {
      const updatePayload: Record<string, unknown> = {
        username: clampStr(profile.username || `creator_${targetUid.slice(0, 6)}`, 60),
        displayName: clampStr(profile.displayName || profile.username || 'Creator', 100),
        bio: clampStr(profile.bio, 600),
        avatarUrl: safeUrl(profile.avatarUrl),
        coverUrl: safeUrl(profile.coverUrl),
        accountType,
        localUserId: Math.max(0, Number(profile.id) || 0),
        updatedAt: serverTimestamp(),
      };
      if (canSetProtected) {
        updatePayload.isVerified = Boolean(profile.isVerified);
        updatePayload.followersCount = Math.max(0, Number(profile.followersCount) || 0);
      }
      await updateDoc(publicRef, updatePayload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, publicPath);
  }

  if (activeUid === targetUid || canSetProtected) {
    const privatePath = `users/${targetUid}`;
    try {
      const privateRef = doc(db, 'users', targetUid);
      const existingPrivate = await getDoc(privateRef);
      if (!existingPrivate.exists()) {
        await setDoc(privateRef, {
          uid: targetUid,
          localUserId: Math.max(0, Number(profile.id) || 0),
          email: clampStr(profile.email || auth.currentUser?.email || '', 200),
          username: clampStr(profile.username || `creator_${targetUid.slice(0, 6)}`, 60),
          displayName: clampStr(profile.displayName || profile.username || 'Creator', 100),
          accountType,
          role: canSetProtected && profile.role === 'admin' ? 'admin' : 'user',
          isVerified: canSetProtected ? Boolean(profile.isVerified) : false,
          isSuspended: canSetProtected ? Boolean(profile.isSuspended) : false,
          monetizationEligible: canSetProtected ? Boolean(profile.monetizationEligible) : false,
          monetizationStatus:
            canSetProtected &&
            ['not_applied', 'pending', 'approved', 'rejected', 'suspended'].includes(
              profile.monetizationStatus,
            )
              ? profile.monetizationStatus
              : 'not_applied',
          country: clampStr(profile.country || '', 8),
          payoutMethod: clampStr(profile.payoutMethod || '', 160),
          emailVerified: Boolean(profile.emailVerified || auth.currentUser?.emailVerified),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const privUpdate: Record<string, unknown> = {
          displayName: clampStr(profile.displayName || profile.username || 'Creator', 100),
          username: clampStr(profile.username || `creator_${targetUid.slice(0, 6)}`, 60),
          accountType,
          country: clampStr(profile.country || '', 8),
          payoutMethod: clampStr(profile.payoutMethod || '', 160),
          localUserId: Math.max(0, Number(profile.id) || 0),
          emailVerified: Boolean(profile.emailVerified || auth.currentUser?.emailVerified),
          updatedAt: serverTimestamp(),
        };
        if (canSetProtected) {
          privUpdate.role = profile.role === 'admin' ? 'admin' : 'user';
          privUpdate.isVerified = Boolean(profile.isVerified);
          privUpdate.isSuspended = Boolean(profile.isSuspended);
          privUpdate.monetizationEligible = Boolean(profile.monetizationEligible);
          privUpdate.monetizationStatus = profile.monetizationStatus || 'not_applied';
        }
        await updateDoc(privateRef, privUpdate);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, privatePath);
    }
  }

  if (canSetProtected && profile.role === 'admin' && activeUid === targetUid) {
    const adminPath = `admins/${targetUid}`;
    try {
      const adminRef = doc(db, 'admins', targetUid);
      const snap = await getDoc(adminRef);
      if (!snap.exists()) {
        await setDoc(adminRef, {
          uid: targetUid,
          email: clampStr(profile.email || auth.currentUser?.email || '', 200),
          grantedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, adminPath);
    }
  }
}

export async function syncMediaToFirestore(
  item: MediaItem,
  storagePath = '',
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;

  const docId = `media_${safeId(item.id)}`;
  const mediaPath = `media/${docId}`;
  const isAdmin = isBootstrappedAdmin();
  const mediaType =
    item.mediaType === 'video' || item.mediaType === 'short' || item.mediaType === 'music'
      ? item.mediaType
      : 'video';
  const moderationStatus =
    item.moderationStatus === 'pending' ||
    item.moderationStatus === 'approved' ||
    item.moderationStatus === 'rejected'
      ? item.moderationStatus
      : 'approved';
  const mediaUrl = safeUrl(item.mediaUrl || item.audioUrl);
  if (!mediaUrl) return;

  try {
    const mediaRef = doc(db, 'media', docId);
    const snap = await getDoc(mediaRef);
    if (!snap.exists()) {
      await setDoc(mediaRef, {
        localMediaId: Math.max(0, Number(item.id) || 0),
        creatorUid: safeId(uid),
        creatorLocalId: Math.max(0, Number(item.creatorId) || 0),
        mediaType,
        title: clampStr(item.title || 'Untitled Release', 200),
        description: clampStr(item.description, 4000),
        category: clampStr(item.category, 80),
        genre: clampStr(item.genre, 80),
        artistName: clampStr(item.artistName, 120),
        featuringArtists: clampStr(item.featuringArtists, 200),
        releaseDate: clampStr(item.releaseDate, 32),
        mediaUrl,
        audioUrl: safeUrl(item.audioUrl),
        thumbnailUrl: safeUrl(item.thumbnailUrl),
        thumbnailMobileUrl: safeUrl(item.thumbnailMobileUrl || item.thumbnailUrl),
        storagePath: clampStr(storagePath, 400),
        durationSeconds: Math.min(86400, Math.max(0, Math.round(Number(item.durationSeconds) || 0))),
        viewsCount: isAdmin ? Math.max(0, Number(item.viewsCount) || 0) : 0,
        likesCount: isAdmin ? Math.max(0, Number(item.likesCount) || 0) : 0,
        dislikesCount: isAdmin ? Math.max(0, Number(item.dislikesCount) || 0) : 0,
        moderationStatus:
          isAdmin ? moderationStatus : moderationStatus === 'rejected' ? 'pending' : moderationStatus,
        isAdEnabled: Boolean(item.isAdEnabled),
        creatorName: clampStr(item.creatorName, 100),
        creatorUsername: clampStr(item.creatorUsername, 60),
        creatorAvatar: safeUrl(item.creatorAvatar),
        creatorVerified: Boolean(item.creatorVerified),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data();
      if (existingData?.creatorUid === uid || isAdmin) {
        const updatePayload: Record<string, unknown> = {
          title: clampStr(item.title || 'Untitled Release', 200),
          description: clampStr(item.description, 4000),
          category: clampStr(item.category, 80),
          genre: clampStr(item.genre, 80),
          artistName: clampStr(item.artistName, 120),
          featuringArtists: clampStr(item.featuringArtists, 200),
          releaseDate: clampStr(item.releaseDate, 32),
          durationSeconds: Math.min(86400, Math.max(0, Math.round(Number(item.durationSeconds) || 0))),
          isAdEnabled: Boolean(item.isAdEnabled),
          thumbnailUrl: safeUrl(item.thumbnailUrl),
          thumbnailMobileUrl: safeUrl(item.thumbnailMobileUrl || item.thumbnailUrl),
          creatorName: clampStr(item.creatorName, 100),
          creatorUsername: clampStr(item.creatorUsername, 60),
          creatorAvatar: safeUrl(item.creatorAvatar),
          updatedAt: serverTimestamp(),
        };
        if (isAdmin) {
          updatePayload.moderationStatus = moderationStatus;
          updatePayload.viewsCount = Math.max(0, Number(item.viewsCount) || 0);
          updatePayload.likesCount = Math.max(0, Number(item.likesCount) || 0);
          updatePayload.dislikesCount = Math.max(0, Number(item.dislikesCount) || 0);
        }
        await updateDoc(mediaRef, updatePayload);
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, mediaPath);
  }
}

export async function syncMediaThumbnailToFirestore(
  mediaId: number,
  thumbnailUrl: string,
  thumbnailMobileUrl?: string,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const docId = `media_${safeId(mediaId)}`;
  const path = `media/${docId}`;
  try {
    const refDoc = doc(db, 'media', docId);
    const snap = await getDoc(refDoc);
    if (!snap.exists()) return;
    if (snap.data()?.creatorUid === uid || isBootstrappedAdmin()) {
      await updateDoc(refDoc, {
        thumbnailUrl: safeUrl(thumbnailUrl),
        thumbnailMobileUrl: safeUrl(thumbnailMobileUrl || thumbnailUrl),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncReactionToFirestore(
  mediaId: number,
  userReaction: 'like' | 'dislike' | null,
  nextLikesCount: number,
  nextDislikesCount: number,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;

  const docId = `media_${safeId(mediaId)}`;
  const reactionPath = `media/${docId}/reactions/${uid}`;
  try {
    const reactRef = doc(db, 'media', docId, 'reactions', safeId(uid));
    if (userReaction === null) {
      await deleteDoc(reactRef);
    } else {
      const existing = await getDoc(reactRef);
      if (!existing.exists()) {
        await setDoc(reactRef, {
          uid: safeId(uid),
          reaction: userReaction,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(reactRef, {
          reaction: userReaction,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, reactionPath);
  }

  const mediaPath = `media/${docId}`;
  try {
    const mediaRef = doc(db, 'media', docId);
    const snap = await getDoc(mediaRef);
    if (snap.exists()) {
      const currentLikes = Number(snap.data()?.likesCount ?? 0);
      const currentDislikes = Number(snap.data()?.dislikesCount ?? 0);
      const boundedLikes = Math.min(
        currentLikes + 1,
        Math.max(Math.max(0, currentLikes - 1), nextLikesCount),
      );
      const boundedDislikes = Math.min(
        currentDislikes + 1,
        Math.max(Math.max(0, currentDislikes - 1), nextDislikesCount),
      );
      await updateDoc(mediaRef, {
        likesCount: boundedLikes,
        dislikesCount: boundedDislikes,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, mediaPath);
  }
}

export async function syncMediaViewToFirestore(mediaId: number): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const docId = `media_${safeId(mediaId)}`;
  const path = `media/${docId}`;
  try {
    const mediaRef = doc(db, 'media', docId);
    const snap = await getDoc(mediaRef);
    if (snap.exists()) {
      const currentViews = Number(snap.data()?.viewsCount ?? 0);
      await updateDoc(mediaRef, {
        viewsCount: currentViews + 1,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncCommentToFirestore(
  mediaId: number,
  comment: CommentItem,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const mediaDocId = `media_${safeId(mediaId)}`;
  const commentDocId = `c_${safeId(comment.id)}`;
  const path = `media/${mediaDocId}/comments/${commentDocId}`;
  try {
    const commentRef = doc(db, 'media', mediaDocId, 'comments', commentDocId);
    const snap = await getDoc(commentRef);
    if (!snap.exists()) {
      await setDoc(commentRef, {
        mediaId: mediaDocId,
        authorUid: safeId(uid),
        authorLocalId: Math.max(0, Number(comment.userId) || 0),
        authorName: clampStr(comment.authorName || 'Creator', 100),
        authorUsername: clampStr(comment.authorUsername || '', 60),
        authorAvatar: safeUrl(comment.authorAvatar),
        authorVerified: Boolean(comment.authorVerified),
        parentId: comment.parentId ? `c_${safeId(comment.parentId)}` : null,
        body: clampStr(comment.body, 2000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteCommentFromFirestore(
  mediaId: number,
  commentId: number,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const mediaDocId = `media_${safeId(mediaId)}`;
  const commentDocId = `c_${safeId(commentId)}`;
  const path = `media/${mediaDocId}/comments/${commentDocId}`;
  try {
    await deleteDoc(doc(db, 'media', mediaDocId, 'comments', commentDocId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncSubscriptionToFirestore(
  creatorLocalId: number,
  subscriberLocalId: number,
  subscribed: boolean,
  creatorUid?: string,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const resolvedCreatorUid = safeId(creatorUid || `local_user_${creatorLocalId}`);
  if (resolvedCreatorUid === uid) return;

  const subDocId = `${safeId(uid)}_${resolvedCreatorUid}`;
  const path = `subscriptions/${subDocId}`;
  try {
    const subRef = doc(db, 'subscriptions', subDocId);
    if (subscribed) {
      const snap = await getDoc(subRef);
      if (!snap.exists()) {
        await setDoc(subRef, {
          subscriberUid: safeId(uid),
          creatorUid: resolvedCreatorUid,
          subscriberLocalId: Math.max(0, Number(subscriberLocalId) || 0),
          creatorLocalId: Math.max(0, Number(creatorLocalId) || 0),
          createdAt: serverTimestamp(),
        });
      }
    } else {
      await deleteDoc(subRef);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncDirectMessageToFirestore(
  msg: DirectMessage,
  recipientUid?: string,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const targetRecipientUid = safeId(recipientUid || `local_user_${msg.recipientId}`);
  if (targetRecipientUid === uid) return;

  const msgDocId = `dm_${safeId(msg.id)}`;
  const path = `directMessages/${msgDocId}`;
  try {
    const dmRef = doc(db, 'directMessages', msgDocId);
    const snap = await getDoc(dmRef);
    if (!snap.exists()) {
      await setDoc(dmRef, {
        senderUid: safeId(uid),
        recipientUid: targetRecipientUid,
        senderLocalId: Math.max(0, Number(msg.senderId) || 0),
        recipientLocalId: Math.max(0, Number(msg.recipientId) || 0),
        participants: [safeId(uid), targetRecipientUid],
        body: clampStr(msg.body, 2000),
        isRead: Boolean(msg.isRead),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeToDirectMessagesFirestore(
  uid: string,
  onUpdate: (count: number) => void,
): () => void {
  const path = 'directMessages';
  const q = query(
    collection(db, path),
    where('participants', 'array-contains', uid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      onUpdate(snapshot.size);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function syncNotificationToFirestore(
  notif: Pick<NotificationItem, 'id' | 'type' | 'title' | 'message' | 'linkRoute' | 'isRead'>,
  recipientUid: string,
  actorUid?: string | null,
): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const docId = `notif_${safeId(notif.id)}`;
  const path = `notifications/${docId}`;
  try {
    const refDoc = doc(db, 'notifications', docId);
    const snap = await getDoc(refDoc);
    if (!snap.exists()) {
      await setDoc(refDoc, {
        recipientUid: safeId(recipientUid),
        actorUid: actorUid ? safeId(actorUid) : safeId(uid),
        type: clampStr(notif.type || 'system', 40),
        title: clampStr(notif.title || 'Notification', 160),
        message: clampStr(notif.message || '', 600),
        linkRoute: clampStr(notif.linkRoute || '', 120),
        isRead: Boolean(notif.isRead),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function markNotificationsReadInFirestore(): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const path = 'notifications';
  try {
    const q = query(
      collection(db, path),
      where('recipientUid', '==', uid),
      where('isRead', '==', false),
      limit(50),
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => {
      batch.update(d.ref, { isRead: true, updatedAt: serverTimestamp() });
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncReportToFirestore(params: {
  mediaItemId?: number | null;
  reason: string;
  details?: string;
}): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid) return;
  const reportId = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `reports/${reportId}`;
  try {
    await setDoc(doc(db, 'reports', reportId), {
      reporterUid: safeId(uid),
      mediaItemId: params.mediaItemId ? `media_${safeId(params.mediaItemId)}` : null,
      reason: clampStr(params.reason, 160),
      details: clampStr(params.details || '', 1500),
      status: 'open',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function syncSiteSettingsToFirestore(config: SiteConfig): Promise<void> {
  if (!isBootstrappedAdmin()) return;
  const entries: Array<[string, string]> = [
    ['site_name', clampStr(config.siteName, 2000)],
    ['site_tagline', clampStr(config.siteTagline, 2000)],
    ['site_description', clampStr(config.siteDescription, 2000)],
    ['hero_cta_primary', clampStr(config.heroCtaPrimary, 2000)],
    ['hero_cta_secondary', clampStr(config.heroCtaSecondary, 2000)],
    ['featured_announcement', clampStr(config.featuredAnnouncement, 2000)],
    ['support_email', clampStr(config.supportEmail, 2000)],
    ['maintenance_mode', String(Boolean(config.maintenanceMode))],
    ['allow_new_registrations', String(Boolean(config.allowNewRegistrations))],
    ['allow_public_uploads', String(Boolean(config.allowPublicUploads))],
    ['require_content_approval', String(Boolean(config.requireContentApproval))],
    ['creator_rev_share_pct', String(config.creatorRevSharePct ?? 70)],
    ['min_withdrawal_cents', String(config.minWithdrawalCents ?? 2500)],
  ];

  const batch = writeBatch(db);
  for (const [key, value] of entries) {
    batch.set(doc(db, 'siteSettings', key), {
      key,
      value,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'siteSettings');
  }
}

export async function syncAdminAuditLogToFirestore(params: {
  action: string;
  targetType: string;
  targetId?: string | number | null;
  summary: string;
}): Promise<void> {
  const uid = getActiveFirebaseUid();
  if (!uid || !isBootstrappedAdmin()) return;
  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `adminAuditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'adminAuditLogs', logId), {
      adminUid: safeId(uid),
      adminEmail: clampStr(auth.currentUser?.email || '', 200),
      action: clampStr(params.action, 80),
      targetType: clampStr(params.targetType, 60),
      targetId: params.targetId != null ? safeId(params.targetId) : '',
      summary: clampStr(params.summary, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function bulkSyncExistingDataToFirestore(payload: {
  users: UserProfile[];
  media: MediaItem[];
  siteConfig?: SiteConfig | null;
}): Promise<{ syncedUsers: number; syncedMedia: number; syncedSettings: number }> {
  if (!isBootstrappedAdmin()) {
    throw new Error(
      'Sign in with Google as verified admin (genosayt@gmail.com) to push bulk records to Cloud Firestore.',
    );
  }

  let syncedUsers = 0;
  for (const u of payload.users.slice(0, 100)) {
    const targetUid = safeId(u.uid || `local_user_${u.id}`);
    const publicRef = doc(db, 'userProfiles', targetUid);
    const existingPublic = await getDoc(publicRef);
    const accountType =
      u.accountType === 'artist' || u.accountType === 'creator' || u.accountType === 'listener'
        ? u.accountType
        : 'creator';
    if (!existingPublic.exists()) {
      await setDoc(publicRef, {
        uid: targetUid,
        localUserId: Math.max(0, Number(u.id) || 0),
        username: clampStr(u.username || `user_${u.id}`, 60),
        displayName: clampStr(u.displayName || u.username || 'Creator', 100),
        bio: clampStr(u.bio || '', 600),
        avatarUrl: safeUrl(u.avatarUrl),
        coverUrl: safeUrl(u.coverUrl),
        accountType,
        isVerified: Boolean(u.isVerified),
        followersCount: Math.max(0, Number(u.followersCount) || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const privateRef = doc(db, 'users', targetUid);
    const existingPriv = await getDoc(privateRef);
    if (!existingPriv.exists()) {
      await setDoc(privateRef, {
        uid: targetUid,
        localUserId: Math.max(0, Number(u.id) || 0),
        email: clampStr(u.email, 200),
        username: clampStr(u.username || `user_${u.id}`, 60),
        displayName: clampStr(u.displayName || u.username || 'Creator', 100),
        accountType,
        role: u.role === 'admin' ? 'admin' : 'user',
        isVerified: Boolean(u.isVerified),
        isSuspended: Boolean(u.isSuspended),
        monetizationEligible: Boolean(u.monetizationEligible),
        monetizationStatus: ['not_applied', 'pending', 'approved', 'rejected', 'suspended'].includes(
          u.monetizationStatus,
        )
          ? u.monetizationStatus
          : 'not_applied',
        country: clampStr(u.country || '', 8),
        payoutMethod: clampStr(u.payoutMethod || '', 160),
        emailVerified: Boolean(u.emailVerified),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    syncedUsers += 1;
  }

  let syncedMedia = 0;
  for (const m of payload.media.slice(0, 100)) {
    const mediaUrl = safeUrl(m.mediaUrl || m.audioUrl);
    if (!mediaUrl) continue;
    const docId = `media_${safeId(m.id)}`;
    const mediaRef = doc(db, 'media', docId);
    const snap = await getDoc(mediaRef);
    const creatorUid = safeId(
      payload.users.find((u) => u.id === m.creatorId)?.uid || `local_user_${m.creatorId}`,
    );
    if (!snap.exists()) {
      await setDoc(mediaRef, {
        localMediaId: Math.max(0, Number(m.id) || 0),
        creatorUid,
        creatorLocalId: Math.max(0, Number(m.creatorId) || 0),
        mediaType:
          m.mediaType === 'video' || m.mediaType === 'short' || m.mediaType === 'music'
            ? m.mediaType
            : 'video',
        title: clampStr(m.title || 'Untitled', 200),
        description: clampStr(m.description, 4000),
        category: clampStr(m.category, 80),
        genre: clampStr(m.genre, 80),
        artistName: clampStr(m.artistName, 120),
        featuringArtists: clampStr(m.featuringArtists, 200),
        releaseDate: clampStr(m.releaseDate, 32),
        mediaUrl,
        audioUrl: safeUrl(m.audioUrl),
        thumbnailUrl: safeUrl(m.thumbnailUrl),
        thumbnailMobileUrl: safeUrl(m.thumbnailMobileUrl || m.thumbnailUrl),
        storagePath: '',
        durationSeconds: Math.min(86400, Math.max(0, Math.round(Number(m.durationSeconds) || 0))),
        viewsCount: Math.max(0, Number(m.viewsCount) || 0),
        likesCount: Math.max(0, Number(m.likesCount) || 0),
        dislikesCount: Math.max(0, Number(m.dislikesCount) || 0),
        moderationStatus:
          m.moderationStatus === 'pending' ||
          m.moderationStatus === 'approved' ||
          m.moderationStatus === 'rejected'
            ? m.moderationStatus
            : 'approved',
        isAdEnabled: Boolean(m.isAdEnabled),
        creatorName: clampStr(m.creatorName, 100),
        creatorUsername: clampStr(m.creatorUsername, 60),
        creatorAvatar: safeUrl(m.creatorAvatar),
        creatorVerified: Boolean(m.creatorVerified),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    syncedMedia += 1;
  }

  let syncedSettings = 0;
  if (payload.siteConfig) {
    await syncSiteSettingsToFirestore(payload.siteConfig);
    syncedSettings = 13;
  }

  await syncAdminAuditLogToFirestore({
    action: 'firebase_bulk_sync',
    targetType: 'database',
    summary: `Synced ${syncedUsers} users, ${syncedMedia} media items, and ${syncedSettings} site settings to Cloud Firestore.`,
  });

  return { syncedUsers, syncedMedia, syncedSettings };
}
