export type OutboundMail = {
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  text: string;
  /** Bare RFC 5322 message id, without angle brackets. */
  messageId: string;
  inReplyTo?: string;
  references: string[];
};

export type SendResult = {
  providerMessageId: string;
  /** Message-ID returned by the provider, if it reports one. May include brackets. */
  rfcMessageId?: string;
};

export type SesCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  sessionToken?: string;
};

export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderError";
  }
}

export function redactSecrets(value: string): string {
  return value
    .replace(/re_[A-Za-z0-9]+/g, "re_[redacted]")
    .replace(/AKIA[0-9A-Z]{16}/g, "AKIA[redacted]")
    .replace(/ASIA[0-9A-Z]{16}/g, "ASIA[redacted]")
    .slice(0, 400);
}
