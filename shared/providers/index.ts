import { sendWithResend } from "./resend";
import { sendWithSes } from "./ses";
import type { OutboundMail, SendResult, SesCredentials } from "./types";

export type { OutboundMail, SendResult, SesCredentials } from "./types";
export { ProviderError } from "./types";

export type ProviderName = "resend" | "ses";

export async function deliverMail(
  provider: ProviderName,
  mail: OutboundMail,
  creds: { resendApiKey?: string; ses?: SesCredentials },
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  if (provider === "resend") return sendWithResend(mail, creds.resendApiKey ?? "", fetchImpl);
  if (!creds.ses) throw new Error("SES credentials are not set");
  return sendWithSes(mail, creds.ses, fetchImpl);
}
