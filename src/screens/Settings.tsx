import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../convex/_generated/api";
import { errorText, withTimeout } from "../errors";

type Status = {
  activeProvider: "resend" | "ses";
  sesRegion: string;
  resendConfigured: boolean;
  sesConfigured: boolean;
  hmacConfigured: boolean;
  passwordConfigured: boolean;
  inboundUrl: string;
};

export function SettingsScreen({ token }: { token: string }) {
  const settings = useQuery(api.settings.get, { sessionToken: token });
  const aliases = useQuery(api.inbox.listAliases, { sessionToken: token });
  const failures = useQuery(api.inbox.listFailures, { sessionToken: token });
  const saveProvider = useMutation(api.settings.setProvider);
  const addAlias = useMutation(api.settings.addAlias);
  const removeAlias = useMutation(api.settings.removeAlias);
  const loadStatus = useAction(api.settings.providerStatus);

  const [provider, setProvider] = useState<"resend" | "ses">("resend");
  const [region, setRegion] = useState("us-east-1");
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!settings) return;
    setProvider(settings.provider);
    setRegion(settings.sesRegion);
  }, [settings?.provider, settings?.sesRegion]);

  useEffect(() => {
    let cancelled = false;
    void withTimeout(
      loadStatus({ sessionToken: token }),
      20_000,
      "Could not reach Convex to read which provider keys are set.",
    )
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorText(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [loadStatus, token, settings?.provider, settings?.sesRegion]);

  async function onProvider(event: FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await saveProvider({ sessionToken: token, provider, sesRegion: region });
      setMessage("Sending provider saved.");
    } catch (caught) {
      setError(errorText(caught));
    }
  }

  async function onAlias(event: FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await addAlias({ sessionToken: token, address });
      setAddress("");
      setMessage("Alias added. Mail to it will land in this inbox.");
    } catch (caught) {
      setError(errorText(caught));
    }
  }

  return (
    <div className="settings">
      <section>
        <h2>1. Receive mail</h2>
        <p>
          Point Cloudflare Email Routing at the worker in <code>worker/</code>. The worker posts each raw message to
          your deployment.
        </p>
        <label>
          Inbound URL
          <input readOnly value={status?.inboundUrl || "Available after the deployment sets CONVEX_SITE_URL"} />
        </label>
        <ul className="checks">
          <li className={status?.hmacConfigured ? "pass" : "fail"}>
            INBOUND_HMAC_SECRET {status?.hmacConfigured ? "is set" : "is missing"}
          </li>
          <li className={status?.passwordConfigured ? "pass" : "fail"}>
            OWNER_PASSWORD {status?.passwordConfigured ? "is set" : "is missing"}
          </li>
        </ul>
        <p className="hint">
          Set both with <code>npx convex env set</code>. The worker secret must be the same string. Nothing on this
          page can read the secret back.
        </p>
      </section>

      <section>
        <h2>2. Aliases you answer as</h2>
        <p>Addresses are also created automatically from mail that arrives. Add one here if you want to write first.</p>
        <form onSubmit={onAlias} className="inline-form">
          <label>
            Address
            <input
              type="email"
              required
              placeholder="hello@example.com"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
          </label>
          <button type="submit">Add alias</button>
        </form>
        <ul className="alias-admin">
          {(aliases ?? []).map((alias) => (
            <li key={alias._id}>
              <span>
                {alias.address}
                <small>
                  {alias.threadCount}
                  {alias.threadCountCapped ? "+" : ""} threads
                </small>
              </span>
              {alias.threadCount === 0 ? (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    void removeAlias({ sessionToken: token, aliasId: alias._id }).catch((caught) =>
                      setError(errorText(caught)),
                    );
                  }}
                >
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>3. Check DNS</h2>
        <p>From a checkout of this repo, before you send:</p>
        <pre>{`go build -o domain-inbox ./cmd/domain-inbox
./domain-inbox doctor example.com
./domain-inbox doctor example.com --dkim-selector resend --json`}</pre>
        <p className="hint">
          The doctor looks up SPF, DKIM, DMARC, and MX for a domain you own. It does not change DNS.
        </p>
      </section>

      <section>
        <h2>4. Send replies</h2>
        <p>Replies leave through your Resend or Amazon SES account, from the alias you pick.</p>
        <form onSubmit={onProvider} className="stack-form">
          <fieldset>
            <legend>Provider</legend>
            <label className="choice">
              <input
                type="radio"
                name="provider"
                checked={provider === "resend"}
                onChange={() => setProvider("resend")}
              />
              Resend
            </label>
            <label className="choice">
              <input type="radio" name="provider" checked={provider === "ses"} onChange={() => setProvider("ses")} />
              Amazon SES
            </label>
          </fieldset>
          <label>
            SES region
            <input value={region} onChange={(event) => setRegion(event.target.value)} spellCheck={false} />
          </label>
          <button type="submit">Save provider</button>
        </form>
        <ul className="checks">
          <li className={status?.resendConfigured ? "pass" : "warn"}>
            RESEND_API_KEY {status?.resendConfigured ? "is set" : "is not set"}
          </li>
          <li className={status?.sesConfigured ? "pass" : "warn"}>
            AWS access key and secret {status?.sesConfigured ? "are set" : "are not set"}
          </li>
        </ul>
      </section>

      <section>
        <h2>Ingest errors</h2>
        {failures === undefined ? <p className="hint">Loading…</p> : null}
        {failures && failures.length === 0 ? <p className="hint">No failed deliveries.</p> : null}
        <ul className="failures">
          {(failures ?? []).map((job) => (
            <li key={job._id}>
              <strong>{job.envelopeTo || "(no envelope recipient)"}</strong>
              <span>{new Date(job.receivedAt).toLocaleString()}</span>
              <span>{job.error}</span>
            </li>
          ))}
        </ul>
      </section>
      {message ? <p className="form-ok">{message}</p> : null}
      {error ? <p className="form-error">{error}</p> : null}
    </div>
  );
}
