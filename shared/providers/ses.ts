import { formatMessageId, referenceHeader } from "../mail/threading";
import { signAwsRequest } from "./sigv4";
import { ProviderError, redactSecrets, type OutboundMail, type SendResult, type SesCredentials } from "./types";

type FetchLike = typeof fetch;

export async function sendWithSes(
  mail: OutboundMail,
  creds: SesCredentials,
  fetchImpl: FetchLike = fetch,
): Promise<SendResult> {
  if (!creds.accessKeyId || !creds.secretAccessKey) {
    throw new ProviderError("AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are not set");
  }
  if (!/^[a-z0-9-]+$/.test(creds.region)) throw new ProviderError("AWS region is not a valid region name");

  const messageHeaders: Array<{ Name: string; Value: string }> = [
    { Name: "Message-ID", Value: formatMessageId(mail.messageId) },
  ];
  if (mail.inReplyTo) {
    messageHeaders.push({ Name: "In-Reply-To", Value: formatMessageId(mail.inReplyTo) });
  }
  const references = referenceHeader(mail.references);
  if (references) messageHeaders.push({ Name: "References", Value: references });

  const body = JSON.stringify({
    FromEmailAddress: mail.from,
    Destination: {
      ToAddresses: mail.to,
      ...(mail.cc.length > 0 ? { CcAddresses: mail.cc } : {}),
    },
    Content: {
      Simple: {
        Subject: { Data: mail.subject, Charset: "UTF-8" },
        Body: { Text: { Data: mail.text, Charset: "UTF-8" } },
        Headers: messageHeaders,
      },
    },
  });

  const url = new URL(`https://email.${creds.region}.amazonaws.com/v2/email/outbound-emails`);
  const signed = await signAwsRequest({
    method: "POST",
    url,
    region: creds.region,
    service: "ses",
    headers: { "content-type": "application/json" },
    body,
    accessKeyId: creds.accessKeyId,
    secretAccessKey: creds.secretAccessKey,
    sessionToken: creds.sessionToken,
  });

  const response = await fetchImpl(url, {
    method: "POST",
    headers: signed.headers,
    body,
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new ProviderError(`SES rejected the message (${response.status}): ${redactSecrets(raw)}`);
  }
  try {
    const parsed = JSON.parse(raw) as { MessageId?: unknown };
    if (typeof parsed.MessageId !== "string" || !parsed.MessageId) {
      throw new ProviderError("SES did not return a message id");
    }
    return { providerMessageId: parsed.MessageId };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("SES returned a response that was not JSON");
  }
}
