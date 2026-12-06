import { useAction } from "convex/react";
import { useState, type FormEvent } from "react";
import { api } from "../../convex/_generated/api";
import { errorText, withTimeout } from "../errors";
import { useSession } from "../session";

export function LoginScreen() {
  const { accept } = useSession();
  const login = useAction(api.auth.login);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await withTimeout(
        login({ password }),
        20_000,
        "The Convex deployment did not respond. Check VITE_CONVEX_URL and that `npx convex dev` is running.",
      );
      accept(result.token);
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="gate">
      <form className="card" onSubmit={onSubmit}>
        <p className="eyebrow">domain-inbox</p>
        <h1>Sign in</h1>
        <p>This deployment has one passphrase, set as <code>OWNER_PASSWORD</code> on Convex.</p>
        <label>
          Passphrase
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error ? <p className="form-error">{error}</p> : null}
        <button type="submit" disabled={busy}>
          {busy ? "Checking…" : "Open inbox"}
        </button>
      </form>
    </main>
  );
}
