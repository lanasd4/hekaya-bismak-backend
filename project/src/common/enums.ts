/**
 * The ERD stores these values as plain `text` columns (with CHECK constraints, see prisma/constraints.sql),
 * so they are string constants here instead of Prisma enums. Always use these constants, never raw strings.
 */
const values = <T extends Record<string, string>>(o: T) => Object.values(o) as T[keyof T][];

export const Role = { PARENT: 'parent', NARRATOR: 'narrator', EDITOR: 'editor', SCHOOL_ADMIN: 'school_admin', ADMIN: 'admin' } as const;
export type Role = (typeof Role)[keyof typeof Role];

export const Gender = { BOY: 'boy', GIRL: 'girl' } as const;
export type Gender = (typeof Gender)[keyof typeof Gender];

export const CategoryKind = { THEME: 'theme', VALUE: 'value' } as const;
export type CategoryKind = (typeof CategoryKind)[keyof typeof CategoryKind];

export const PlanKind = { SINGLE_STORY: 'single_story', SUBSCRIPTION: 'subscription', SCHOOL_PACKAGE: 'school_package', PRINT_CARD: 'print_card' } as const;
export type PlanKind = (typeof PlanKind)[keyof typeof PlanKind];

export const OrderStatus = { PENDING: 'pending', PAID: 'paid', FAILED: 'failed', REFUNDED: 'refunded', CANCELLED: 'cancelled' } as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const PaymentStatus = { INITIATED: 'initiated', SUCCEEDED: 'succeeded', FAILED: 'failed', REFUNDED: 'refunded' } as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const CreditSource = { PURCHASE: 'purchase', GIFT: 'gift', SCHOOL_PACKAGE: 'school_package', ADMIN_GRANT: 'admin_grant', SUBSCRIPTION: 'subscription' } as const;
export type CreditSource = (typeof CreditSource)[keyof typeof CreditSource];

export const SubscriptionStatus = { ACTIVE: 'active', PAUSED: 'paused', CANCELLED: 'cancelled', EXPIRED: 'expired' } as const;
export type SubscriptionStatus = (typeof SubscriptionStatus)[keyof typeof SubscriptionStatus];

export const DeliveryStatus = { PENDING: 'pending', DELIVERED: 'delivered', SKIPPED: 'skipped' } as const;
export type DeliveryStatus = (typeof DeliveryStatus)[keyof typeof DeliveryStatus];

export const GiftStatus = { ACTIVE: 'active', REDEEMED: 'redeemed', EXPIRED: 'expired', CANCELLED: 'cancelled' } as const;
export type GiftStatus = (typeof GiftStatus)[keyof typeof GiftStatus];

export const OrgType = { SCHOOL: 'school', NURSERY: 'nursery' } as const;
export type OrgType = (typeof OrgType)[keyof typeof OrgType];

export const OrgStatus = { PENDING: 'pending', ACTIVE: 'active', SUSPENDED: 'suspended' } as const;
export type OrgStatus = (typeof OrgStatus)[keyof typeof OrgStatus];

export const RequestStatus = {
  DRAFT: 'draft', // saved by the parent, not sent yet (no credit spent, invisible to the automation)
  PENDING: 'pending', // sent: waiting for the automation to write the script
  GENERATING_SCRIPT: 'generating_script', // the automation owns it (claimed)
  SCRIPT_REVIEW: 'script_review', // a reviewer reads / edits / approves the script
  GENERATING_MEDIA: 'generating_media', // approved: the automation makes the audio + cover
  MEDIA_REVIEW: 'media_review', // a reviewer listens / looks and approves
  PUBLISHED: 'published',
  FAILED: 'failed', // see failedStage + failureReason
  CANCELLED: 'cancelled',
} as const;
export type RequestStatus = (typeof RequestStatus)[keyof typeof RequestStatus];

export const StoryStatus = { PENDING_REVIEW: 'pending_review', PUBLISHED: 'published', REJECTED: 'rejected' } as const;
export type StoryStatus = (typeof StoryStatus)[keyof typeof StoryStatus];

export const ReviewStage = { SCRIPT: 'script', AUDIO: 'audio' } as const;
export type ReviewStage = (typeof ReviewStage)[keyof typeof ReviewStage];

export const Verdict = { APPROVED: 'approved', REJECTED: 'rejected' } as const;
export type Verdict = (typeof Verdict)[keyof typeof Verdict];

export const PrintStatus = {
  AWAITING_PAYMENT: 'awaiting_payment',
  QUEUED: 'queued',
  PRINTED: 'printed',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled',
} as const;
export type PrintStatus = (typeof PrintStatus)[keyof typeof PrintStatus];

export const ListenVia = { APP: 'app', QR: 'qr', SHARE: 'share' } as const;
export type ListenVia = (typeof ListenVia)[keyof typeof ListenVia];

// notifications.type
export const NotificationType = {
  ORDER_PAID: 'order_paid',
  SCRIPT_READY: 'script_ready', // reviewers: a generated script waits for review
  REQUEST_FAILED: 'request_failed', // reviewers: the automation could not finish a request
  REQUEST_CANCELLED: 'request_cancelled', // owner: a request was cancelled and the credit returned
  ANNOUNCEMENT: 'announcement',
  REQUEST_SUBMITTED: 'request_submitted', // staff: new work in the queue
  SCRIPT_APPROVED: 'script_approved', // narrator: your recording job is ready
  AUDIO_SUBMITTED: 'audio_submitted', // editor: audio waiting for review
  AUDIO_REJECTED: 'audio_rejected', // narrator: please re-record
  STORY_READY: 'story_ready', // parent: your story is ready
  GIFT_REDEEMED: 'gift_redeemed',
  SUBSCRIPTION_ENDING: 'subscription_ending',
  PRINT_STATUS: 'print_status',
  ORG_APPROVED: 'org_approved',
  REVIEW_RECEIVED: 'review_received',
} as const;
export type NotificationType = (typeof NotificationType)[keyof typeof NotificationType];

export const enumValues = values;

export const RequestKind = { CUSTOMER: 'customer', ADMIN_FOR_USER: 'admin_for_user', SAMPLE: 'sample' } as const;
export type RequestKind = (typeof RequestKind)[keyof typeof RequestKind];

export const FailedStage = { SCRIPT: 'script', MEDIA: 'media' } as const;
export type FailedStage = (typeof FailedStage)[keyof typeof FailedStage];
