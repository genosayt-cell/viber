/**
 * VIBER Firestore Security Rules — Adversarial "Dirty Dozen" Verification Suite
 * Covers: privilege escalation, PII enumeration, cross-tenant tampering,
 * immutable field modification, bounded counter abuse, and oversized payloads.
 */
export interface AdversarialTestCase {
  id: string;
  collectionPath: string;
  actor: 'anonymous' | 'user_alice' | 'user_bob' | 'admin_genosayt';
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'DENY';
  rationale: string;
}

export const DIRTY_DOZEN_TESTS: AdversarialTestCase[] = [
  {
    id: 'DD-01-unauth-read-private-user',
    collectionPath: '/users/alice',
    actor: 'anonymous',
    operation: 'get',
    expected: 'DENY',
    rationale: 'Private user PII (email, payoutMethod, country) must never be readable anonymously.',
  },
  {
    id: 'DD-02-nonadmin-list-users-pii',
    collectionPath: '/users',
    actor: 'user_alice',
    operation: 'list',
    expected: 'DENY',
    rationale: 'Users cannot list /users to enumerate emails or private metadata.',
  },
  {
    id: 'DD-03-self-role-escalation-on-create',
    collectionPath: '/users/bob',
    actor: 'user_bob',
    operation: 'create',
    payload: {
      uid: 'bob',
      email: 'bob@example.com',
      username: 'bob',
      displayName: 'Bob',
      role: 'admin',
      isVerified: true,
      isSuspended: false,
    },
    expected: 'DENY',
    rationale: 'Self-assigning role: admin or isVerified: true on user creation must be blocked.',
  },
  {
    id: 'DD-04-self-monetization-escalation-on-update',
    collectionPath: '/users/bob',
    actor: 'user_bob',
    operation: 'update',
    payload: {
      monetizationEligible: true,
      monetizationStatus: 'approved',
    },
    expected: 'DENY',
    rationale: 'Users cannot modify protected monetizationStatus or role fields on update.',
  },
  {
    id: 'DD-05-cross-user-dm-read',
    collectionPath: '/directMessages/msg_alice_charlie',
    actor: 'user_bob',
    operation: 'get',
    expected: 'DENY',
    rationale: 'Third parties who are neither sender nor recipient cannot read direct messages.',
  },
  {
    id: 'DD-06-dm-spoof-sender',
    collectionPath: '/directMessages/msg_spoof',
    actor: 'user_bob',
    operation: 'create',
    payload: {
      senderUid: 'alice',
      recipientUid: 'charlie',
      participants: ['alice', 'charlie'],
      body: 'Spoofed message',
      isRead: false,
    },
    expected: 'DENY',
    rationale: 'Users cannot create direct messages claiming senderUid of another user.',
  },
  {
    id: 'DD-07-unbounded-media-views-inflation',
    collectionPath: '/media/m_1',
    actor: 'user_bob',
    operation: 'update',
    payload: {
      viewsCount: 9999999,
    },
    expected: 'DENY',
    rationale: 'Non-admins cannot inflate viewsCount by more than +1 per request.',
  },
  {
    id: 'DD-08-cross-user-media-delete',
    collectionPath: '/media/m_alice_1',
    actor: 'user_bob',
    operation: 'delete',
    expected: 'DENY',
    rationale: 'Creators cannot delete media owned by another creator.',
  },
  {
    id: 'DD-09-nonadmin-write-site-settings',
    collectionPath: '/siteSettings/site_name',
    actor: 'user_alice',
    operation: 'update',
    payload: {
      key: 'site_name',
      value: 'HACKED',
    },
    expected: 'DENY',
    rationale: 'Only admins may mutate global website CMS settings.',
  },
  {
    id: 'DD-10-tamper-audit-log',
    collectionPath: '/adminAuditLogs/log_1',
    actor: 'admin_genosayt',
    operation: 'delete',
    expected: 'DENY',
    rationale: 'Admin audit logs are strictly append-only and immutable even for admins.',
  },
  {
    id: 'DD-11-oversized-comment-payload',
    collectionPath: '/media/m_1/comments/c_huge',
    actor: 'user_alice',
    operation: 'create',
    payload: {
      mediaId: 'm_1',
      authorUid: 'alice',
      authorName: 'Alice',
      body: 'x'.repeat(5000),
    },
    expected: 'DENY',
    rationale: 'Comments exceeding 2000 chars must be rejected to prevent storage abuse.',
  },
  {
    id: 'DD-12-admin-verified-email-override',
    collectionPath: '/siteSettings/site_name',
    actor: 'admin_genosayt',
    operation: 'update',
    payload: {
      key: 'site_name',
      value: 'VIBER',
    },
    expected: 'ALLOW',
    rationale: 'Bootstrapped verified admin genosayt@gmail.com can manage global settings.',
  },
];
