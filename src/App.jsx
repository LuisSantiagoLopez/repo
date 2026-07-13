import { useState, useEffect } from "react";
import { supabase } from "./lib/supabase.js";
import Scoreboard from "./Scoreboard.jsx";

const T = {
  bg: "#FCFCFB", line: "#E9E8E4", ink: "#141413",
  mut: "#8A8983", dim: "#B9B8B2", red: "#A8402F",
};

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = booting

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (session === undefined) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center f-ui" style={{ background: T.bg }}>
        <span className="f-serif" style={{ fontSize: 34, fontStyle: "italic", color: T.ink }}>Scoreboard</span>
        <span className="f-caps mt-3" style={{ fontSize: 9, color: T.dim }}>loading</span>
      </div>
    );
  }

  if (!session) return <Login />;

  return <Scoreboard onSignOut={() => supabase.auth.signOut()} />;
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!email.trim() || !password) return;
    setBusy(true); setErr("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) { setErr(error.message); setBusy(false); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center f-ui px-6" style={{ background: T.bg, color: T.ink }}>
      <div className="w-full sb-fade" style={{ maxWidth: 360 }}>
        <div className="f-serif text-center" style={{ fontSize: 40, fontStyle: "italic", lineHeight: 1 }}>Scoreboard</div>
        <div className="f-caps text-center mt-3" style={{ fontSize: 9, color: T.mut }}>
          70% the four · 30% the rest
        </div>

        <div className="mt-12 flex flex-col gap-6">
          <div>
            <div className="f-caps mb-1" style={{ fontSize: 9, color: T.mut }}>Email</div>
            <input value={email} onChange={e => setEmail(e.target.value)} type="email" autoComplete="email" aria-label="Email"
              onKeyDown={e => e.key === "Enter" && submit()}
              className="w-full py-2.5 bg-transparent"
              style={{ fontSize: 14, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}` }} />
          </div>
          <div>
            <div className="f-caps mb-1" style={{ fontSize: 9, color: T.mut }}>Password</div>
            <input value={password} onChange={e => setPassword(e.target.value)} type="password" autoComplete="current-password" aria-label="Password"
              onKeyDown={e => e.key === "Enter" && submit()}
              className="w-full py-2.5 bg-transparent"
              style={{ fontSize: 14, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}` }} />
          </div>
          {err && <div style={{ fontSize: 12, color: T.red }}>{err}</div>}
          <button onClick={submit} disabled={busy}
            className="rounded-full py-3 mt-2"
            style={{ fontSize: 13.5, fontWeight: 500, background: T.ink, color: T.bg, opacity: busy ? 0.6 : 1 }}>
            {busy ? "Entering…" : "Enter"}
          </button>
        </div>
      </div>
    </div>
  );
}
