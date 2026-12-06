import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { prepareHtml } from "../../shared/mail/sanitize";
import { replyRecipients, replySubject } from "../../shared/mail/threading";
import { useSession } from "../session";
import { Composer } from "./Composer";
import { SettingsScreen } from "./Settings";

export function InboxScreen() {
  const { token, clear } = useSession();
  const logout = useMutation(api.auth.logout);
  const [view, setView] = useState<"inbox" | "settings">("inbox");
  const [aliasId, setAliasId] = useState<Id<"aliases"> | "all">("all");
  const [threadId, setThreadId] = useState<Id<"threads"> | null>(null);
  const [search, setSearch] = useState("");
  const [composing, setComposing] = useState(false);

  const aliases = useQuery(api.inbox.listAliases, token ? { sessionToken: token } : "skip");
  const threads = useQuery(
    api.inbox.listThreads,
    token
      ? {
          sessionToken: token,
          aliasId: aliasId === "all" ? undefined : aliasId,
          search: search.trim() || undefined,
        }
      : "skip",
  );

  const showReading = view === "inbox" && (threadId !== null || composing);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="mark" aria-hidden="true" />
          domain-inbox
        </div>
        <nav>
          <button type="button" className={view === "inbox" ? "nav on" : "nav"} onClick={() => setView("inbox")}>
            Inbox
          </button>
          <button
            type="button"
            className={view === "settings" ? "nav on" : "nav"}
            onClick={() => setView("settings")}
          >
            Setup
          </button>
          <button
            type="button"
            className="nav"
            onClick={() => {
              if (token) void logout({ sessionToken: token });
              clear();
            }}
          >
            Log out
          </button>
        </nav>
      </header>
      {view === "settings" && token ? <SettingsScreen token={token} /> : null}
      {view === "inbox" && token ? (
        <div className="workspace" data-show={showReading ? "reading" : "list"}>
          <aside className="aliases" aria-label="Aliases">
            <button
              type="button"
              className={aliasId === "all" ? "alias on" : "alias"}
              onClick={() => {
                setAliasId("all");
                setThreadId(null);
                setComposing(false);
              }}
            >
              All aliases
            </button>
            {(aliases ?? []).map((alias) => (
              <button
                key={alias._id}
                type="button"
                className={aliasId === alias._id ? "alias on" : "alias"}
                onClick={() => {
                  setAliasId(alias._id);
                  setThreadId(null);
                  setComposing(false);
                }}
              >
                <span className={alias.unread ? "dot on" : "dot"} aria-hidden="true" />
                {alias.address}
              </button>
            ))}
          </aside>
          <section className="list" aria-label="Threads">
            <form
              className="search"
              onSubmit={(event) => {
                event.preventDefault();
              }}
            >
              <label>
                Search subject or snippet
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search the latest 200"
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  setComposing(true);
                  setThreadId(null);
                }}
                disabled={!aliases || aliases.length === 0}
              >
                New
              </button>
            </form>
            {threads === undefined ? <p className="hint">Loading mail…</p> : null}
            {threads && threads.length === 0 ? (
              <p className="empty">No threads yet. Delivered mail shows up here, grouped by conversation.</p>
            ) : null}
            <ul>
              {(threads ?? []).map((thread) => (
                <li key={thread._id}>
                  <button
                    type="button"
                    className={thread._id === threadId ? "thread on" : "thread"}
                    onClick={() => {
                      setThreadId(thread._id);
                      setComposing(false);
                    }}
                  >
                    <span className="thread-top">
                      <span className={thread.unread ? "subject unread" : "subject"}>{thread.subject}</span>
                      <time dateTime={new Date(thread.lastMessageAt).toISOString()}>
                        {formatWhen(thread.lastMessageAt)}
                      </time>
                    </span>
                    <span className="meta">{thread.aliasAddress}</span>
                    <span className="snippet">{thread.snippet || "No preview"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="reading" aria-label="Conversation">
            <button
              type="button"
              className="back"
              onClick={() => {
                setThreadId(null);
                setComposing(false);
              }}
            >
              Back
            </button>
            {composing ? (
              <Composer
                key="new"
                token={token}
                aliases={aliases ?? []}
                defaultAliasId={aliasId === "all" ? aliases?.[0]?._id : aliasId}
                onSent={(id) => {
                  setComposing(false);
                  setThreadId(id);
                }}
              />
            ) : null}
            {!composing && threadId ? (
              <ThreadPane
                token={token}
                threadId={threadId}
                aliases={aliases ?? []}
              />
            ) : null}
            {!composing && !threadId ? <p className="empty">Select a thread, or start one from an alias.</p> : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}

function ThreadPane({
  token,
  threadId,
  aliases,
}: {
  token: string;
  threadId: Id<"threads">;
  aliases: Array<{ _id: Id<"aliases">; address: string }>;
}) {
  const detail = useQuery(api.inbox.getThread, { sessionToken: token, threadId });
  const markRead = useMutation(api.inbox.markThreadRead);
  const [images, setImages] = useState(false);

  useEffect(() => {
    if (!detail?.thread.unread) return;
    void markRead({ sessionToken: token, threadId });
  }, [detail?.thread.unread, markRead, threadId, token]);

  const replyTarget = useMemo(() => {
    const messages = detail?.messages ?? [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message && message.direction === "in" && message.sendStatus !== "failed") return message;
    }
    return messages[messages.length - 1];
  }, [detail]);

  if (detail === undefined) return <p className="hint">Loading thread…</p>;
  if (detail === null) return <p className="empty">This thread is gone.</p>;

  const prefill = replyTarget
    ? replyRecipients({
        fromAddress: replyTarget.fromAddress,
        replyToAddress: replyTarget.replyToAddress || undefined,
        to: replyTarget.to,
        cc: replyTarget.cc,
        ourAddresses: aliases.map((alias) => alias.address),
        replyAll: false,
      })
    : { to: [], cc: [] };

  return (
    <article>
      <header className="thread-head">
        <h2>{detail.thread.subject}</h2>
        <p>{detail.thread.aliasAddress}</p>
      </header>
      <ol className="messages">
        {detail.messages.map((message) => (
          <li key={message._id} className={message.direction === "out" ? "message out" : "message in"}>
            <div className="message-top">
              <strong>{message.fromName ? `${message.fromName} <${message.fromAddress}>` : message.fromAddress || "Unknown sender"}</strong>
              <time dateTime={new Date(message.date).toISOString()}>{formatWhen(message.date)}</time>
            </div>
            <p className="meta">
              To {message.to.join(", ") || "—"}
              {message.cc.length > 0 ? ` · Cc ${message.cc.join(", ")}` : ""}
              {message.direction === "out" ? ` · ${message.sendStatus || "sent"} via ${message.provider || "provider"}` : ""}
            </p>
            {message.sendStatus === "failed" ? <p className="form-error">{message.sendError}</p> : null}
            <pre className="body">{message.textBody || "(empty message)"}</pre>
            {message.htmlBody ? (
              <details>
                <summary>HTML version</summary>
                <label className="choice">
                  <input type="checkbox" checked={images} onChange={(event) => setImages(event.target.checked)} />
                  Load remote images
                </label>
                <iframe
                  className="html-frame"
                  sandbox=""
                  title="HTML message"
                  srcDoc={prepareHtml(message.htmlBody, images)}
                />
              </details>
            ) : null}
            {message.attachments.length > 0 ? (
              <ul className="files">
                {message.attachments.map((attachment) => (
                  <AttachmentLink key={attachment._id} token={token} attachment={attachment} />
                ))}
              </ul>
            ) : null}
            {message.hasRaw ? <RawLink token={token} messageId={message._id} /> : null}
          </li>
        ))}
      </ol>
      {replyTarget ? (
        <Composer
          key={replyTarget._id}
          token={token}
          aliases={aliases}
          defaultAliasId={detail.thread.aliasId}
          threadId={detail.thread._id}
          replyToMessageId={replyTarget._id}
          initialTo={prefill.to.join(", ")}
          initialCc={prefill.cc.join(", ")}
          initialSubject={replySubject(detail.thread.subject)}
          replySource={{
            fromAddress: replyTarget.fromAddress,
            replyToAddress: replyTarget.replyToAddress || undefined,
            to: replyTarget.to,
            cc: replyTarget.cc,
          }}
          ourAddresses={aliases.map((alias) => alias.address)}
        />
      ) : null}
    </article>
  );
}

function AttachmentLink({
  token,
  attachment,
}: {
  token: string;
  attachment: { _id: Id<"attachments">; filename: string; contentType: string; size: number };
}) {
  const url = useQuery(api.inbox.attachmentUrl, { sessionToken: token, attachmentId: attachment._id });
  const label = `${attachment.filename} (${formatSize(attachment.size)})`;
  if (!url) return <li>{label}</li>;
  return (
    <li>
      <a href={url} download={attachment.filename}>
        {label}
      </a>
    </li>
  );
}

function RawLink({ token, messageId }: { token: string; messageId: Id<"messages"> }) {
  const url = useQuery(api.inbox.rawUrl, { sessionToken: token, messageId });
  if (!url) return null;
  return (
    <p>
      <a href={url} download>
        Download original
      </a>
    </p>
  );
}

function formatWhen(ms: number): string {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
