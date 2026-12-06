/** Raw messages larger than this are refused before parsing. */
export const MAX_RAW_BYTES = 10 * 1024 * 1024;

/** Attachments above this are omitted; the raw message is still stored. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** Stored text and HTML are truncated to this many characters. */
export const MAX_BODY_CHARS = 100_000;

/** Inbound HMAC timestamps must fall inside this window (seconds). */
export const HMAC_WINDOW_SEC = 300;

/** Inbox list and search look at this many recent threads. */
export const THREAD_LIST_LIMIT = 200;

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
