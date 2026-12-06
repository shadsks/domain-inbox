import { useAction } from "convex/react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { replyRecipients } from "../../shared/mail/threading";
import { errorText, withTimeout } from "../errors";

type AliasChoice = { _id: Id<"aliases">; address: string };

export function Composer({
  token,
  aliases,
  defaultAliasId,
  threadId,
  replyToMessageId,
  initialTo = "",
  initialCc = "",
  initialSubject = "",
  replySource,
  ourAddresses = [],
  onSent,
}: {
  token: string;
  aliases: AliasChoice[];
  defaultAliasId?: Id<"aliases">;
  threadId?: Id<"threads">;
  replyToMessageId?: Id<"messages">;
  initialTo?: string;
  initialCc?: string;
  initialSubject?: string;
  replySource?: { fromAddress: string; replyToAddress?: string; to: string[]; cc: string[] };
  ourAddresses?: string[];
  onSent?: (threadId: Id<"threads">) => void;
}) {
  const send = useAction(api.send.send);
  const [aliasId, setAliasId] = useState<Id<"aliases"> | "">(defaultAliasId ?? aliases[0]?._id ?? "");
  const [to, setTo] = useState(initialTo);
  const [cc, setCc] = useState(initialCc);
  const [subject, setSubject] = useState(initialSubject);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!aliasId && defaultAliasId) setAliasId(defaultAliasId);
  }, [aliasId, defaultAliasId]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!aliasId) {
      setError("Add an alias in Setup before sending.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await withTimeout(send({
        sessionToken: token,
        aliasId,
        threadId,
        replyToMessageId,
        to: splitList(to),
        cc: splitList(cc),
        subject,
        text,
      }), 30_000, "The send request did not finish. Check the provider key and the deployment.");
      setText("");
      if (onSent) onSent(result.threadId);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="composer" onSubmit={onSubmit}>
      <h3>{replyToMessageId ? "Reply" : "New message"}</h3>
      <label>
        From
        <select value={aliasId} onChange={(event) => setAliasId(event.target.value as Id<"aliases">)}>
          {aliases.map((alias) => (
            <option key={alias._id} value={alias._id}>
              {alias.address}
            </option>
          ))}
        </select>
      </label>
      <label>
        To
        <input value={to} onChange={(event) => setTo(event.target.value)} required placeholder="person@example.com" />
      </label>
      <label>
        Cc
        <input value={cc} onChange={(event) => setCc(event.target.value)} placeholder="optional" />
      </label>
      {replySource ? (
        <button
          type="button"
          className="ghost"
          onClick={() => {
            const next = replyRecipients({ ...replySource, ourAddresses, replyAll: true });
            setTo(next.to.join(", "));
            setCc(next.cc.join(", "));
          }}
        >
          Reply all
        </button>
      ) : null}
      <label>
        Subject
        <input value={subject} onChange={(event) => setSubject(event.target.value)} required />
      </label>
      <label>
        Message
        <textarea value={text} onChange={(event) => setText(event.target.value)} required rows={8} />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
      <button type="submit" disabled={busy || aliases.length === 0}>
        {busy ? "Sending…" : "Send"}
      </button>
    </form>
  );
}

function splitList(value: string): string[] {
  return value
    .split(/[,\n;]/)
    .map((part) => part.trim())
    .filter(Boolean);
}
