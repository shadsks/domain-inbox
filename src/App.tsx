import { ConvexProvider, ConvexReactClient, useQuery } from "convex/react";
import { useEffect, useMemo, type ReactNode } from "react";
import { Component } from "react";
import { api } from "../convex/_generated/api";
import { InboxScreen } from "./screens/Inbox";
import { LoginScreen } from "./screens/Login";
import { SessionProvider, useSession } from "./session";

export function App() {
  const url = import.meta.env.VITE_CONVEX_URL?.trim();
  if (!url) return <MissingConfig />;
  return <ConfiguredApp url={url} />;
}

function ConfiguredApp({ url }: { url: string }) {
  const client = useMemo(() => new ConvexReactClient(url), [url]);
  return (
    <ConvexProvider client={client}>
      <SessionProvider>
        <Boundary>
          <SessionGate />
        </Boundary>
      </SessionProvider>
    </ConvexProvider>
  );
}

function SessionGate() {
  const { token, clear } = useSession();
  const valid = useQuery(api.auth.sessionValid, token ? { sessionToken: token } : "skip");
  useEffect(() => {
    if (token && valid === false) clear();
  }, [token, valid, clear]);
  if (!token) return <LoginScreen />;
  if (valid !== true) return <p className="status-line">Checking session…</p>;
  return <InboxScreen />;
}

function MissingConfig() {
  return (
    <main className="gate">
      <section className="card">
        <p className="eyebrow">domain-inbox</p>
        <h1>Connect a Convex deployment</h1>
        <p>
          The app reads <code>VITE_CONVEX_URL</code> from <code>.env.local</code>. Run <code>npx convex dev</code> once
          and it will write that file, then start <code>npm run dev</code>.
        </p>
      </section>
    </main>
  );
}

class Boundary extends Component<{ children: ReactNode }, { message?: string }> {
  state: { message?: string } = {};

  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }

  render() {
    if (this.state.message) {
      return (
        <main className="gate">
          <section className="card">
            <h1>The inbox hit an error</h1>
            <p>{this.state.message}</p>
            <button type="button" onClick={() => this.setState({ message: undefined })}>
              Try again
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}
