import { formatMessageId, referenceHeader } from "../mail/threading";
import { ProviderError, redactSecrets, type OutboundMail, type SendResult } from "./types";

type FetchLike = typeof fetch;

export async function sendWithResend(
  mail: OutboundMail,
  apiKey: string,
  fetchImpl: FetchLike = fetch,
): Promise<SendResult> {
  if (!apiKey) throw new ProviderError("RESEND_API_KEY is not set");
  const headers: Record<string, string> = {
    "Message-ID": formatMessageId(mail.messageId),
  };
  if (mail.inReplyTo) headers["In-Reply-To"] = formatMessageId(mail.inReplyTo);
  const references = referenceHeader(mail.references);
  if (references) headers.References = references;

  const payload: Record<string, unknown> = {
    from: mail.from,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
    headers,
  };
  if (mail.cc.length > 0) payload.cc = mail.cc;

  const response = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new ProviderError(`Resend rejected the message (${response.status}): ${redactSecrets(raw)}`);
  }
  let providerMessageId = "";
  try {
    const parsed = JSON.parse(raw) as { id?: unknown };
    if (typeof parsed.id === "string") providerMessageId = parsed.id;
  } catch {
    throw new ProviderError("Resend returned a response that was not JSON");
  }
  if (!providerMessageId) throw new ProviderError("Resend did not return a message id");

  let rfcMessageId: string | undefined;
  try {
    const lookup = await fetchImpl(`https://api.resend.com/emails/${encodeURIComponent(providerMessageId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (lookup.ok) {
      const body = (await lookup.json()) as { message_id?: unknown };
      if (typeof body.message_id === "string" && body.message_id.trim()) rfcMessageId = body.message_id.trim();
    }
  } catch {
    // The send already succeeded. Threading falls back to the Message-ID we set.
  }
  return { providerMessageId, rfcMessageId };
}
