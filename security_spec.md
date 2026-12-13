# VIBER Cloud Firestore Security Specification

## 1. Access Matrix & PII Separation
- **Public Creator Profiles (`/userProfiles/{userId}`)**: Contains only non-sensitive public creator attribution fields (`uid`, `username`, `displayName`, `bio`, `avatarUrl`, `coverUrl`, `accountType`, `isVerified`, `followersCount`, timestamps). Zero PII (`email`, `payoutMethod`, `country`). Readable by all users; writable only by owner (excluding `isVerified`, `followersCount`, `uid`, `createdAt`) or verified admins.
- **Private User Accounts (`/users/{userId}`)**: Contains PII (`email`, `country`, `payoutMethod`, `role`, `monetizationStatus`). `get` allowed strictly for owner or admin; `list` allowed strictly for admin. Owners may only update safe profile preferences; `role`, `isVerified`, `isSuspended`, `monetizationEligible`, `monetizationStatus`, `email`, and `uid` are locked to admins.
- **FCM Tokens (`/users/{userId}/fcmTokens/{tokenId}`)**: Strictly owner or admin read/write.
- **Admins (`/admins/{userId}`)**: Dedicated admin registry. Bootstrapped for verified `genosayt@gmail.com` (`request.auth.token.email == 'genosayt@gmail.com' && request.auth.token.email_verified == true`) plus `/admins/{uid}` membership. Only admins can list or modify admin docs.
- **Media Catalog (`/media/{mediaId}`)**: Approved items are publicly readable (`get` and `list`); pending/rejected items are readable only by their creator or admins. Creators can create items owned by their UID (`viewsCount`, `likesCount`, `dislikesCount` initialized to 0 unless admin-synced) and edit descriptive/thumbnail fields. Signed-in users may update counter deltas within strict bounds (`+1` view, `±1` like/dislike). Only owner or admin may delete.
- **Media Reactions (`/media/{mediaId}/reactions/{userId}`)**: Per-user `like`/`dislike` docs keyed by `request.auth.uid`, readable/writable only by that user (or admin).
- **Comments (`/media/{mediaId}/comments/{commentId}`)**: Publicly readable; signed-in users create comments attributed to their `authorUid`; authors can edit `body` or delete; admins can moderate/delete.
- **Direct Messages (`/directMessages/{messageId}`)**: Readable (`get`/`list`) only by `senderUid`, `recipientUid`, `participants`, or admins. Created only by `senderUid == request.auth.uid`. Recipient can mark `isRead` only; message body/participants are immutable.
- **Notifications (`/notifications/{notificationId}`)**: Readable (`get`/`list`) only by `recipientUid` or admins. Recipients can toggle `isRead` or delete their own notifications.
- **Subscriptions (`/subscriptions/{subId}`)**: Signed-in users can read, create (where `subscriberUid == request.auth.uid`), and delete their own subscription records.
- **Website Settings (`/siteSettings/{settingKey}`)**: Publicly readable CMS config (no secrets); admin-only writes.
- **Reports (`/reports/{reportId}`)**: Reporters can read their own report and create `status == 'open'`; only admins can list, review, update status, or delete.
- **Admin Audit Logs (`/adminAuditLogs/{logId}`)**: Admin-only read/create, immutable (`update`, `delete` always denied).
- **Storage (`/storage.rules`)**: Public read for published creator media/covers/avatars; authenticated user-scoped writes (`uploads/{folder}/{userId}/...`) with strict content-type & file-size limits (150 MB video/audio, 10 MB images).
