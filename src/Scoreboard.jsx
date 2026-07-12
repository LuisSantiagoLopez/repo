import { useState, useEffect, useMemo, useRef } from "react";
import {
  Settings, X, Check, Plus, Minus, Star, ChevronLeft, ChevronRight, Trash2, Undo2, LogOut
} from "lucide-react";
import { supabase } from "./lib/supabase.js";

/* ============================================================
   SCOREBOARD · editorial
   — 4 priorities (one per category) carry 70% of every frame;
     everything else carries 30%. Grades computed, never set.
   — Persistence: one Supabase row per user (RLS-scoped).
   ============================================================ */

/* ---------- palette: paper white, ink, hairlines; color only where the grade is ---------- */
const T = {
  bg: "#FCFCFB", well: "#F5F4F1", line: "#E9E8E4",
  ink: "#141413", mut: "#8A8983", dim: "#B9B8B2",
  red: "#A8402F", amber: "#A67C2E", green: "#3E6B54", elite: "#141413",
};

const gradeMeta = (g) =>
  g == null ? { label: "—", c: T.dim } :
  g >= 90 ? { label: "Elite", c: T.elite } :
  g >= 70 ? { label: "On track", c: T.green } :
  g >= 50 ? { label: "Drifting", c: T.amber } :
            { label: "Red", c: T.red };

const DEFAULT_CATS = [
  { id: "hf",   name: "Higgsfield — work",                                              short: "HF" },
  { id: "net",  name: "Network — founders/investors · side projects · X/LinkedIn",     short: "NET" },
  { id: "base", name: "Base — exercise · looks · Puh · apartment · savings/investments", short: "BASE" },
  { id: "cal",  name: "UC Berkeley — admission",                                       short: "CAL" },
];

/* ---------- dates ---------- */
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const MONTHS_FULL = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DOW = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const DOW1 = ["M","T","W","T","F","S","S"];
function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const fromKey = (k) => { const [y, m, dd] = k.split("-").map(Number); return new Date(y, m - 1, dd); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const weekStart = (d) => { const x = new Date(d); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); x.setHours(0,0,0,0); return x; };
const weekLabel = (mon) => { const sun = addDays(mon, 6); return `${MONTHS[mon.getMonth()]} ${mon.getDate()} – ${MONTHS[sun.getMonth()]} ${sun.getDate()}`; };
const defaultQEnd = () => { const n = new Date(); const q = Math.floor(n.getMonth() / 3); return dateKey(new Date(n.getFullYear(), q * 3 + 3, 0)); };
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

/* ---------- grade math: 70% priorities · 30% the rest ---------- */
const itemComp = (it) => !it ? null : (it.target > 0 ? clamp01((it.current || 0) / it.target) : (it.done ? 1 : 0));
const prioComp = (prio, cats) => {
  const vals = cats.map(c => prio?.[c.id]).filter(Boolean).map(itemComp);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
};
const listComp = (list) => (list && list.length) ? list.filter(t => t.done).length / list.length : null;
const grade70 = (p, e) => {
  if (p == null && e == null) return null;
  if (p == null) return Math.round(e * 100);
  if (e == null) return Math.round(p * 100);
  return Math.round((0.7 * p + 0.3 * e) * 100);
};

const seedPlan = () => ({ quarter: { prio: {}, extras: [] }, months: {}, weeks: {} });
const getMonth = (plan, k) => plan.months[k] || { prio: {}, extras: [] };
const getWeek = (plan, k) => {
  const w = plan.weeks[k];
  return w ? { prio: w.prio || {}, tasks: w.tasks || [] } : { prio: {}, tasks: [] };
};

/* ============================ APP ============================ */
export default function Scoreboard({ onSignOut }) {
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [cfg, setCfg] = useState({ cats: DEFAULT_CATS.map(c => ({ ...c })), qEnd: defaultQEnd() });
  const [plan, setPlan] = useState(seedPlan());
  const [selWk, setSelWk] = useState(dateKey(weekStart(new Date())));
  const [showSettings, setShowSettings] = useState(false);
  const [saveState, setSaveState] = useState("idle"); // idle | saving | saved | error

  const uidRef = useRef(null);
  const suppressSave = useRef(false);
  const saveT = useRef(null);
  const lastEdit = useRef(0);

  const now = new Date();
  const todayK = dateKey(now);
  const curWk = dateKey(weekStart(now));
  const curMk = monthKey(now);

  /* ---------- load ---------- */
  const load = async () => {
    const { data: userData } = await supabase.auth.getUser();
    uidRef.current = userData?.user?.id ?? null;
    const { data, error } = await supabase
      .from("scoreboard_state")
      .select("config, plan")
      .maybeSingle();
    if (error) { setLoadErr(error.message); setLoaded(true); return; }
    suppressSave.current = true;
    if (data?.config?.cats) setCfg(data.config);
    if (data?.plan) {
      const p = data.plan;
      setPlan({ ...seedPlan(), ...p, quarter: p.quarter || { prio: {}, extras: [] }, months: p.months || {}, weeks: p.weeks || {} });
    }
    setLoaded(true);
  };

  useEffect(() => { load(); }, []); // eslint-disable-line

  /* refetch when coming back to the tab, if nothing is pending locally */
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== "visible") return;
      if (saveT.current) return;
      if (Date.now() - lastEdit.current < 5000) return;
      load();
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, []); // eslint-disable-line

  /* ---------- debounced save (config + plan together, one row) ---------- */
  useEffect(() => {
    if (!loaded) return;
    if (suppressSave.current) { suppressSave.current = false; return; }
    lastEdit.current = Date.now();
    setSaveState("saving");
    clearTimeout(saveT.current);
    saveT.current = setTimeout(async () => {
      saveT.current = null;
      const { error } = await supabase.from("scoreboard_state").upsert({
        user_id: uidRef.current,
        config: cfg,
        plan,
        updated_at: new Date().toISOString(),
      });
      setSaveState(error ? "error" : "saved");
      if (!error) setTimeout(() => setSaveState(s => (s === "saved" ? "idle" : s)), 1500);
    }, 700);
    return () => clearTimeout(saveT.current);
  }, [cfg, plan, loaded]); // eslint-disable-line

  /* ---------- mutations ---------- */
  const mutPlan = (fn) => setPlan(p => { const n = JSON.parse(JSON.stringify(p)); fn(n); return n; });
  const ensureM = (n, k) => { if (!n.months[k]) n.months[k] = { prio: {}, extras: [] }; return n.months[k]; };
  const ensureW = (n, k) => {
    if (!n.weeks[k]) n.weeks[k] = { prio: {}, tasks: [] };
    if (!n.weeks[k].tasks) n.weeks[k].tasks = [];
    if (!n.weeks[k].prio) n.weeks[k].prio = {};
    return n.weeks[k];
  };

  const setPrio = (frame, catId, item) => mutPlan(n => {
    const slot = frame === "quarter" ? n.quarter : frame === "month" ? ensureM(n, curMk) : ensureW(n, selWk);
    if (item == null) delete slot.prio[catId]; else slot.prio[catId] = item;
  });
  const bumpPrio = (frame, catId, dv) => mutPlan(n => {
    const slot = frame === "quarter" ? n.quarter : frame === "month" ? ensureM(n, curMk) : ensureW(n, selWk);
    const it = slot.prio[catId]; if (!it) return;
    if (it.target > 0) it.current = Math.max(0, (it.current || 0) + dv);
    else it.done = dv > 0;
  });
  const addExtra = (frame, text) => mutPlan(n => {
    const slot = frame === "quarter" ? n.quarter : ensureM(n, curMk);
    slot.extras.push({ id: uid(), text, done: false });
  });
  const toggleExtra = (frame, id) => mutPlan(n => {
    const slot = frame === "quarter" ? n.quarter : ensureM(n, curMk);
    const t = slot.extras.find(x => x.id === id); if (t) t.done = !t.done;
  });
  const delExtra = (frame, id) => mutPlan(n => {
    const slot = frame === "quarter" ? n.quarter : ensureM(n, curMk);
    slot.extras = slot.extras.filter(x => x.id !== id);
  });

  const addWkTask = (catId, text, day = null) => mutPlan(n => {
    ensureW(n, selWk).tasks.push({ id: uid(), catId, text, done: false, star: false, day });
  });
  const toggleWkTask = (id) => mutPlan(n => {
    const t = ensureW(n, selWk).tasks.find(x => x.id === id); if (t) t.done = !t.done;
  });
  const starWkTask = (id) => mutPlan(n => {
    const tasks = ensureW(n, selWk).tasks;
    const t = tasks.find(x => x.id === id); if (!t || t.day == null) return;
    const next = !t.star;
    if (next) tasks.forEach(x => { if (x.catId === t.catId && x.day === t.day) x.star = false; });
    t.star = next;
  });
  const assignWkTask = (id, day) => mutPlan(n => {
    const t = ensureW(n, selWk).tasks.find(x => x.id === id); if (!t) return;
    t.day = day;
    if (day == null) t.star = false;
  });
  const delWkTask = (id) => mutPlan(n => {
    const w = ensureW(n, selWk);
    w.tasks = w.tasks.filter(x => x.id !== id);
  });

  const resetAll = async () => {
    if (!window.confirm("Wipe every priority, task and day? This can't be undone.")) return;
    await supabase.from("scoreboard_state").delete().eq("user_id", uidRef.current);
    suppressSave.current = true;
    setCfg({ cats: DEFAULT_CATS.map(c => ({ ...c })), qEnd: defaultQEnd() });
    setPlan(seedPlan()); setSelWk(dateKey(weekStart(new Date())));
    setShowSettings(false);
  };

  /* ---------- grades (auto) ---------- */
  const dayGradeFor = (date) => {
    const wk = getWeek(plan, dateKey(weekStart(date)));
    const idx = (date.getDay() + 6) % 7;
    const tasks = wk.tasks.filter(t => t.day === idx);
    if (!tasks.length) return null;
    const top = tasks.filter(t => t.star), rest = tasks.filter(t => !t.star);
    const p = top.length ? top.filter(t => t.done).length / top.length : null;
    const e = rest.length ? rest.filter(t => t.done).length / rest.length : null;
    return grade70(p, e);
  };

  const weekGradeFor = (wkKey) => {
    const w = getWeek(plan, wkKey);
    const p = prioComp(w.prio, cfg.cats);
    const e = w.tasks.length ? w.tasks.filter(t => t.done).length / w.tasks.length : null;
    return grade70(p, e);
  };

  const grades = useMemo(() => ({
    day: dayGradeFor(now),
    week: weekGradeFor(curWk),
    month: grade70(prioComp(getMonth(plan, curMk).prio, cfg.cats), listComp(getMonth(plan, curMk).extras)),
    quarter: grade70(prioComp(plan.quarter.prio, cfg.cats), listComp(plan.quarter.extras)),
  }), [plan, cfg]); // eslint-disable-line

  const qLeft = useMemo(() => Math.max(0, Math.ceil((new Date(cfg.qEnd + "T23:59:59") - new Date()) / 86400000)), [cfg.qEnd]);
  const selMon = fromKey(selWk);
  const planningAhead = selWk !== curWk;
  const selWeek = getWeek(plan, selWk);
  const pool = selWeek.tasks.filter(t => t.day == null);
  const scheduledCount = selWeek.tasks.length - pool.length;

  if (!loaded) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center f-ui" style={{ background: T.bg }}>
        <span className="f-serif" style={{ fontSize: 34, fontStyle: "italic", color: T.ink }}>Scoreboard</span>
        <span className="f-caps mt-3" style={{ fontSize: 9, color: T.dim }}>loading</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full f-ui" style={{ background: T.bg, color: T.ink }}>
      <div className="mx-auto px-6 sm:px-10 pt-12 pb-28" style={{ maxWidth: 980 }}>

        {/* ---------- masthead ---------- */}
        <header className="flex items-end justify-between">
          <div>
            <div className="f-serif" style={{ fontSize: 36, fontStyle: "italic", lineHeight: 1 }}>Scoreboard</div>
            <div className="f-caps mt-3" style={{ fontSize: 9.5, color: T.mut }}>
              70% the four&ensp;·&ensp;30% the rest&ensp;·&ensp;quarter ends {MONTHS[fromKey(cfg.qEnd).getMonth()]} {fromKey(cfg.qEnd).getDate()}&ensp;·&ensp;
              <span style={{ color: qLeft <= 14 ? T.amber : T.ink }}>{qLeft} days</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="f-caps" style={{ fontSize: 8, color: saveState === "error" ? T.red : T.dim }}>
              {saveState === "saving" ? "saving" : saveState === "saved" ? "saved" : saveState === "error" ? "save failed" : ""}
            </span>
            <button onClick={() => setShowSettings(true)} aria-label="Settings"
              className="p-2 -mr-2" style={{ color: T.dim }}
              onMouseEnter={e => e.currentTarget.style.color = T.ink}
              onMouseLeave={e => e.currentTarget.style.color = T.dim}>
              <Settings size={17} strokeWidth={1.5} />
            </button>
          </div>
        </header>

        {loadErr && (
          <div className="f-caps mt-6" style={{ fontSize: 9, color: T.red }}>
            Couldn't load your data: {loadErr}. Run schema.sql in Supabase, then reload.
          </div>
        )}

        {/* ---------- the four grades ---------- */}
        <section className="mt-12 pt-2 pb-10" style={{ borderTop: `1px solid ${T.ink}` }}>
          <div className="grid grid-cols-2 sm:grid-cols-4">
            {[
              { label: "Day", sub: `${MONTHS[now.getMonth()]} ${now.getDate()}`, g: grades.day },
              { label: "Week", sub: weekLabel(fromKey(curWk)), g: grades.week },
              { label: "Month", sub: MONTHS_FULL[now.getMonth()], g: grades.month },
              { label: "Quarter", sub: `${qLeft} days left`, g: grades.quarter },
            ].map((t, i) => {
              const m = gradeMeta(t.g);
              return (
                <div key={t.label} className="px-2 sm:px-6 py-6 text-center"
                  style={{ borderLeft: i % 2 === 1 ? `1px solid ${T.line}` : "none",
                           borderTop: i > 1 ? `1px solid ${T.line}` : "none" }}>
                  <div className="f-caps" style={{ fontSize: 9.5, color: T.mut }}>{t.label}</div>
                  <div className="f-serif" style={{ fontSize: "clamp(44px, 7vw, 64px)", lineHeight: 1.05, color: m.c, marginTop: 6 }}>
                    {t.g != null ? t.g : "—"}
                  </div>
                  <div className="f-caps" style={{ fontSize: 8.5, color: t.g != null ? m.c : T.dim, marginTop: 4 }}>{m.label}</div>
                  <div style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>{t.sub}</div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ---------- the four: one per category, Q / M / W ---------- */}
        <section className="pt-10 pb-12" style={{ borderTop: `1px solid ${T.line}` }}>
          <div className="flex items-baseline justify-between">
            <span className="f-caps" style={{ fontSize: 10, color: T.ink }}>The four</span>
            <span style={{ fontSize: 11.5, color: T.dim }}>one per category · 70% of each frame</span>
          </div>

          <div className="overflow-x-auto mt-6 -mx-1 px-1">
            <div style={{ minWidth: 660 }}>
              <div className="grid gap-x-4" style={{ gridTemplateColumns: "56px 1fr 1fr 1fr" }}>
                <div />
                <div className="pb-3">
                  <div className="f-caps" style={{ fontSize: 9, color: T.mut }}>Quarter</div>
                  <div style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>ends {MONTHS[fromKey(cfg.qEnd).getMonth()]} {fromKey(cfg.qEnd).getDate()}</div>
                </div>
                <div className="pb-3">
                  <div className="f-caps" style={{ fontSize: 9, color: T.mut }}>Month</div>
                  <div style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>{MONTHS_FULL[now.getMonth()]}</div>
                </div>
                <div className="pb-3 flex items-start justify-between gap-2">
                  <div>
                    <div className="f-caps" style={{ fontSize: 9, color: planningAhead ? T.amber : T.mut }}>
                      Week{planningAhead ? " · planning" : ""}
                    </div>
                    <div style={{ fontSize: 11, color: T.dim, marginTop: 2 }}>{weekLabel(selMon)}</div>
                  </div>
                  <div className="flex shrink-0">
                    <button onClick={() => setSelWk(dateKey(addDays(selMon, -7)))} aria-label="Previous week"
                      className="p-1 text-neutral-400 hover:text-neutral-900"><ChevronLeft size={14} strokeWidth={1.5} /></button>
                    <button onClick={() => setSelWk(dateKey(addDays(selMon, 7)))} aria-label="Next week"
                      className="p-1 text-neutral-400 hover:text-neutral-900"><ChevronRight size={14} strokeWidth={1.5} /></button>
                  </div>
                </div>
              </div>

              {cfg.cats.map((c) => (
                <div key={c.id} className="grid gap-x-4 py-3" style={{
                  gridTemplateColumns: "56px 1fr 1fr 1fr",
                  borderTop: `1px solid ${T.line}`,
                }}>
                  <div className="f-caps pt-3" style={{ fontSize: 9.5, color: T.mut }} title={c.name}>{c.short}</div>
                  <PrioCell item={plan.quarter.prio[c.id]} onSave={it => setPrio("quarter", c.id, it)} onBump={dv => bumpPrio("quarter", c.id, dv)} />
                  <PrioCell item={getMonth(plan, curMk).prio[c.id]} onSave={it => setPrio("month", c.id, it)} onBump={dv => bumpPrio("month", c.id, dv)} />
                  <PrioCell item={selWeek.prio[c.id]} onSave={it => setPrio("week", c.id, it)} onBump={dv => bumpPrio("week", c.id, dv)} />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- the rest: 30% of quarter and month ---------- */}
        <section className="pt-10 pb-12" style={{ borderTop: `1px solid ${T.line}` }}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-14 gap-y-10">
            <ExtraList title="Rest of quarter" items={plan.quarter.extras}
              onAdd={t => addExtra("quarter", t)} onToggle={id => toggleExtra("quarter", id)} onDel={id => delExtra("quarter", id)} />
            <ExtraList title="Rest of month" items={getMonth(plan, curMk).extras}
              onAdd={t => addExtra("month", t)} onToggle={id => toggleExtra("month", id)} onDel={id => delExtra("month", id)} />
          </div>
        </section>

        {/* ---------- rest of week: the pool ---------- */}
        <section className="pt-10 pb-12" style={{ borderTop: `1px solid ${T.line}` }}>
          <div className="flex items-baseline justify-between">
            <span className="f-caps" style={{ fontSize: 10, color: T.ink }}>Rest of week</span>
            <span style={{ fontSize: 11.5, color: T.dim }}>
              30% of the week · {selWeek.tasks.filter(t => t.done).length} of {selWeek.tasks.length || 0}
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: T.dim, marginTop: 4 }}>
            {weekLabel(selMon)} — dump tasks here, then send each to a day{scheduledCount > 0 ? ` · ${scheduledCount} scheduled below` : ""}
          </div>

          <div className="mt-5">
            {pool.length === 0 && (
              <div style={{ fontSize: 12.5, color: T.dim, padding: "14px 0" }}>
                Pool is clear{scheduledCount > 0 ? " — everything is on a day." : ". Load the week."}
              </div>
            )}
            {pool.map((t, i) => {
              const cat = cfg.cats.find(c => c.id === t.catId);
              return (
                <div key={t.id} className="flex items-center gap-3 py-3 group flex-wrap"
                  style={{ borderTop: i > 0 ? `1px solid ${T.line}` : "none" }}>
                  <Chk done={t.done} onClick={() => toggleWkTask(t.id)} />
                  <span className="flex-1 min-w-0" style={{
                    fontSize: 13.5, color: t.done ? T.dim : T.ink,
                    textDecoration: t.done ? "line-through" : "none", wordBreak: "break-word",
                  }}>{t.text}</span>
                  <span className="f-caps shrink-0" style={{ fontSize: 8.5, color: T.dim }}>{cat?.short || "—"}</span>
                  <span className="flex gap-1 shrink-0">
                    {DOW1.map((l, di) => (
                      <button key={di} onClick={() => assignWkTask(t.id, di)}
                        title={`${DOW[di]} ${addDays(selMon, di).getDate()}`}
                        className="f-caps rounded-full border border-neutral-200 text-neutral-400 hover:border-neutral-900 hover:bg-neutral-900 hover:text-white"
                        style={{ fontSize: 8.5, width: 22, height: 22, letterSpacing: 0 }}>{l}</button>
                    ))}
                  </span>
                  <button onClick={() => delWkTask(t.id)} aria-label="Delete"
                    className="p-1 shrink-0 opacity-40 hover:opacity-100" style={{ color: T.mut }}>
                    <X size={14} strokeWidth={1.5} />
                  </button>
                </div>
              );
            })}
          </div>

          <PoolAdd cats={cfg.cats} onAdd={(catId, text) => addWkTask(catId, text, null)} />
        </section>

        {/* ---------- the week, day by day ---------- */}
        <section className="pt-10 pb-12" style={{ borderTop: `1px solid ${T.line}` }}>
          <div className="flex items-baseline justify-between">
            <span className="f-caps" style={{ fontSize: 10, color: T.ink }}>The week, day by day</span>
            <span style={{ fontSize: 11.5, color: T.dim }}>★ top four carry 70% of the day</span>
          </div>

          <div className="overflow-x-auto mt-6 -mx-1 px-1 pb-1">
            <div className="flex gap-3" style={{ minWidth: 1120 }}>
              {Array.from({ length: 7 }, (_, i) => {
                const d = addDays(selMon, i);
                const k = dateKey(d);
                const isToday = k === todayK;
                const g = dayGradeFor(d);
                const gm = gradeMeta(g);
                const dayTasks = selWeek.tasks.filter(t => t.day === i);
                const top = dayTasks.filter(t => t.star);
                const rest = dayTasks.filter(t => !t.star);
                const coveredCats = new Set(top.map(t => t.catId));
                const missing = cfg.cats.filter(c => !coveredCats.has(c.id)).map(c => c.short);
                return (
                  <div key={k} className="rounded-2xl flex flex-col" style={{
                    width: 150, flexShrink: 0, background: T.well,
                    padding: "12px 12px 14px",
                    boxShadow: isToday ? `inset 0 2px 0 0 ${T.ink}` : "none",
                  }}>
                    <div className="flex items-end justify-between">
                      <div>
                        <div className="f-caps" style={{ fontSize: 8.5, color: isToday ? T.ink : T.mut }}>{DOW[i]}</div>
                        <div className="f-serif" style={{ fontSize: 22, lineHeight: 1, marginTop: 2, color: isToday ? T.ink : T.mut }}>
                          {d.getDate()}
                        </div>
                      </div>
                      <span className="f-serif" style={{ fontSize: 20, lineHeight: 1, color: gm.c }}>{g != null ? g : "·"}</span>
                    </div>

                    <div className="flex flex-col gap-1.5 mt-3 flex-1">
                      {dayTasks.length > 0 && (
                        <>
                          <div className="flex items-baseline justify-between">
                            <span className="f-caps" style={{ fontSize: 7.5, color: top.length ? T.ink : T.dim }}>
                              Top {top.length}/4
                            </span>
                            {top.length < 4 && (
                              <span className="f-caps truncate text-right" style={{ fontSize: 7, color: T.dim, maxWidth: 76, letterSpacing: "0.08em" }}
                                title={`No top pick yet for: ${missing.join(", ")}`}>
                                {missing.join(" ")}
                              </span>
                            )}
                          </div>
                          {top.length === 0 && (
                            <span style={{ fontSize: 10.5, color: T.dim }}>tap ★ to set</span>
                          )}
                          {top.map(t => (
                            <TaskCard key={t.id} t={t} cat={cfg.cats.find(c => c.id === t.catId)}
                              onToggle={() => toggleWkTask(t.id)} onStar={() => starWkTask(t.id)}
                              onUnassign={() => assignWkTask(t.id, null)} onDel={() => delWkTask(t.id)} />
                          ))}
                          {rest.length > 0 && (
                            <span className="f-caps mt-1" style={{ fontSize: 7.5, color: T.dim }}>Rest</span>
                          )}
                          {rest.map(t => (
                            <TaskCard key={t.id} t={t} cat={cfg.cats.find(c => c.id === t.catId)}
                              onToggle={() => toggleWkTask(t.id)} onStar={() => starWkTask(t.id)}
                              onUnassign={() => assignWkTask(t.id, null)} onDel={() => delWkTask(t.id)} />
                          ))}
                        </>
                      )}
                    </div>

                    <FromPool pool={pool} cats={cfg.cats} onPick={id => assignWkTask(id, i)} />
                    <AddTask cats={cfg.cats} onAdd={(catId, text) => addWkTask(catId, text, i)} />
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ---------- day grades, last 28 ---------- */}
        <section className="pt-10 pb-12" style={{ borderTop: `1px solid ${T.line}` }}>
          <span className="f-caps" style={{ fontSize: 10, color: T.ink }}>Day grades · last 28</span>
          <div className="flex items-end mt-6" style={{ height: 76, gap: 3, borderBottom: `1px solid ${T.line}` }}>
            {Array.from({ length: 28 }, (_, i) => {
              const d = addDays(new Date(), -(27 - i));
              const g = dayGradeFor(d);
              const col = g == null ? T.line : gradeMeta(g).c;
              return (
                <div key={i} className="flex-1" title={`${DOW[(d.getDay() + 6) % 7]} ${MONTHS[d.getMonth()]} ${d.getDate()}${g != null ? ` — ${g}` : ""}`}
                  style={{ height: g != null ? `${Math.max(g, 5)}%` : 2, background: col, borderRadius: "2px 2px 0 0" }} />
              );
            })}
          </div>
          <div className="flex justify-between mt-2" style={{ fontSize: 10, color: T.dim }}>
            <span>{MONTHS[addDays(new Date(), -27).getMonth()]} {addDays(new Date(), -27).getDate()}</span>
            <span>today</span>
          </div>
        </section>

        {/* ---------- legend ---------- */}
        <section className="pt-10" style={{ borderTop: `1px solid ${T.line}` }}>
          <span className="f-caps" style={{ fontSize: 10, color: T.ink }}>Legend</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-14 mt-5">
            {cfg.cats.map((c) => (
              <div key={c.id} className="flex items-baseline gap-4 py-2.5">
                <span className="f-caps shrink-0" style={{ fontSize: 9, color: T.mut, width: 40 }}>{c.short}</span>
                <span style={{ fontSize: 12.5, color: T.ink }}>{c.name}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* ---------- settings ---------- */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
          style={{ background: "rgba(20,20,19,0.32)", backdropFilter: "blur(4px)" }}
          onClick={() => setShowSettings(false)}>
          <div className="w-full max-w-md rounded-2xl p-8 sb-fade"
            style={{ background: T.bg, boxShadow: "0 24px 64px rgba(20,20,19,0.22)" }}
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <span className="f-serif" style={{ fontSize: 24, fontStyle: "italic" }}>Settings</span>
              <button onClick={() => setShowSettings(false)} aria-label="Close"
                className="p-1 opacity-40 hover:opacity-100" style={{ color: T.ink }}><X size={16} strokeWidth={1.5} /></button>
            </div>

            <div className="f-caps mt-7 mb-1" style={{ fontSize: 9, color: T.mut }}>Categories</div>
            {cfg.cats.map((c, i) => (
              <input key={c.id} value={c.name}
                onChange={e => setCfg(f => ({ ...f, cats: f.cats.map((x, j) => j === i ? { ...x, name: e.target.value } : x) }))}
                className="w-full py-2.5 bg-transparent"
                style={{ fontSize: 13, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}` }} />
            ))}

            <div className="f-caps mt-7 mb-1" style={{ fontSize: 9, color: T.mut }}>Quarter ends</div>
            <input type="date" value={cfg.qEnd}
              onChange={e => e.target.value && setCfg(f => ({ ...f, qEnd: e.target.value }))}
              className="w-full py-2.5 bg-transparent"
              style={{ fontSize: 13, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}`, colorScheme: "light" }} />

            <div className="flex items-center justify-between mt-9">
              <div className="flex items-center gap-5">
                <button onClick={resetAll} className="flex items-center gap-1.5 opacity-70 hover:opacity-100"
                  style={{ fontSize: 12, color: T.red }}>
                  <Trash2 size={12} strokeWidth={1.5} /> Reset
                </button>
                <button onClick={onSignOut} className="flex items-center gap-1.5 opacity-70 hover:opacity-100"
                  style={{ fontSize: 12, color: T.mut }}>
                  <LogOut size={12} strokeWidth={1.5} /> Sign out
                </button>
              </div>
              <button onClick={() => setShowSettings(false)}
                className="rounded-full px-5 py-2"
                style={{ fontSize: 12.5, fontWeight: 500, background: T.ink, color: T.bg }}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================ pieces ============================ */

/* round monochrome checkbox */
function Chk({ done, onClick, size = 17 }) {
  return (
    <button onClick={onClick} aria-label={done ? "Mark not done" : "Mark done"}
      className="rounded-full flex items-center justify-center shrink-0"
      style={{
        width: size, height: size,
        border: `1px solid ${done ? T.ink : "#CFCEC8"}`,
        background: done ? T.ink : "transparent",
        transition: "background .15s, border-color .15s",
      }}>
      {done && <Check size={size - 7} color="#FCFCFB" strokeWidth={3} />}
    </button>
  );
}

/* One priority cell: the single thing for a category in a frame. */
function PrioCell({ item, onSave, onBump }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [target, setTarget] = useState("");
  const [unit, setUnit] = useState("");

  const openEdit = () => {
    setText(item?.text || "");
    setTarget(item?.target ? String(item.target) : "");
    setUnit(item?.unit || "");
    setEditing(true);
  };
  const commit = () => {
    const tx = text.trim();
    if (!tx) { onSave(null); setEditing(false); return; }
    const tg = Number(target);
    onSave({
      text: tx,
      target: tg > 0 ? tg : 0,
      unit: unit.trim(),
      current: tg > 0 ? (item?.current || 0) : 0,
      done: tg > 0 ? false : (item?.done || false),
    });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="rounded-xl p-3 flex flex-col gap-2"
        style={{ background: T.well, boxShadow: `inset 0 0 0 1px ${T.ink}` }}>
        <input autoFocus value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => e.key === "Enter" && commit()}
          placeholder="The one thing"
          className="w-full bg-transparent"
          style={{ fontSize: 12.5, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}`, paddingBottom: 4 }} />
        <div className="flex gap-3">
          <input value={target} onChange={e => setTarget(e.target.value)} type="number"
            onKeyDown={e => e.key === "Enter" && commit()}
            placeholder="target" className="w-16 bg-transparent"
            style={{ fontSize: 12, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}`, paddingBottom: 4 }} />
          <input value={unit} onChange={e => setUnit(e.target.value)}
            onKeyDown={e => e.key === "Enter" && commit()}
            placeholder="unit" className="flex-1 min-w-0 bg-transparent"
            style={{ fontSize: 12, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}`, paddingBottom: 4 }} />
        </div>
        <div className="flex justify-between items-center mt-1">
          <button onClick={() => { onSave(null); setEditing(false); }} style={{ fontSize: 11, color: T.red }}>Clear</button>
          <button onClick={commit} className="rounded-full px-3.5 py-1.5"
            style={{ fontSize: 11, fontWeight: 500, background: T.ink, color: T.bg }}>Save</button>
        </div>
      </div>
    );
  }

  if (!item) {
    return (
      <button onClick={openEdit}
        className="rounded-xl p-3 text-left w-full hover:opacity-80"
        style={{ background: T.well, color: T.dim, fontSize: 12, minHeight: 66 }}>
        + Set
      </button>
    );
  }

  const numeric = item.target > 0;
  const comp = itemComp(item);
  const done = comp >= 1;
  const pct = Math.round(comp * 100);

  return (
    <div className="rounded-xl p-3 flex flex-col justify-between" style={{ background: T.well, minHeight: 66 }}>
      <div className="flex items-start gap-2">
        {!numeric && <Chk done={done} onClick={() => onBump(item.done ? -1 : 1)} size={15} />}
        <button onClick={openEdit} className="text-left flex-1 leading-snug hover:opacity-70" style={{
          fontSize: 12.5, color: done ? T.green : T.ink, wordBreak: "break-word",
          textDecoration: !numeric && done ? "line-through" : "none",
        }}>
          {item.text}
        </button>
      </div>
      {numeric && (
        <div className="mt-2">
          <div className="flex items-center justify-between">
            <button onClick={() => onBump(-1)} aria-label="Decrease"
              className="opacity-40 hover:opacity-100" style={{ color: T.ink }}><Minus size={12} strokeWidth={1.5} /></button>
            <button onClick={openEdit} className="f-serif hover:opacity-70"
              style={{ fontSize: 16, lineHeight: 1, color: done ? T.green : T.ink }}>
              {item.current || 0}<span style={{ color: T.dim }}> / {item.target}{item.unit ? ` ${item.unit}` : ""}</span>
            </button>
            <button onClick={() => onBump(1)} aria-label="Increase"
              className="opacity-40 hover:opacity-100" style={{ color: T.ink }}><Plus size={12} strokeWidth={1.5} /></button>
          </div>
          <div style={{ height: 2, background: "#E2E1DC", marginTop: 8 }}>
            <div style={{ height: 2, width: `${Math.min(100, pct)}%`, background: done ? T.green : T.ink, transition: "width .2s" }} />
          </div>
        </div>
      )}
    </div>
  );
}

/* hairline checklist for the 30% of quarter / month */
function ExtraList({ title, items, onAdd, onToggle, onDel }) {
  const [text, setText] = useState("");
  const submit = () => { if (!text.trim()) return; onAdd(text.trim()); setText(""); };
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="f-caps" style={{ fontSize: 10, color: T.ink }}>{title}</span>
        <span style={{ fontSize: 11.5, color: T.dim }}>
          30%{items.length ? ` · ${items.filter(t => t.done).length} of ${items.length}` : ""}
        </span>
      </div>
      <div className="mt-4">
        {items.length === 0 && (
          <div style={{ fontSize: 12.5, color: T.dim, padding: "10px 0" }}>Nothing here yet. The four carry it all.</div>
        )}
        {items.map((t, i) => (
          <div key={t.id} className="flex items-center gap-3 py-2.5 group"
            style={{ borderTop: i > 0 ? `1px solid ${T.line}` : "none" }}>
            <Chk done={t.done} onClick={() => onToggle(t.id)} size={16} />
            <span className="flex-1" style={{
              fontSize: 13, color: t.done ? T.dim : T.ink,
              textDecoration: t.done ? "line-through" : "none",
            }}>{t.text}</span>
            <button onClick={() => onDel(t.id)} aria-label="Delete"
              className="p-1 opacity-0 group-hover:opacity-60 hover:opacity-100" style={{ color: T.mut }}>
              <X size={13} strokeWidth={1.5} />
            </button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3 mt-1" style={{ borderTop: items.length ? `1px solid ${T.line}` : "none" }}>
        <input value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => e.key === "Enter" && submit()}
          placeholder="Add…"
          className="flex-1 bg-transparent py-2.5"
          style={{ fontSize: 13, color: T.ink, border: "none" }} />
        <button onClick={submit} aria-label="Add" className="p-1 opacity-40 hover:opacity-100" style={{ color: T.ink }}>
          <Plus size={14} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}

/* one task chip inside a day column */
function TaskCard({ t, cat, onToggle, onStar, onUnassign, onDel }) {
  return (
    <div className="rounded-lg p-2 group" style={{
      background: T.bg,
      boxShadow: t.star ? `0 0 0 1px ${T.ink}` : "0 0 0 1px rgba(20,20,19,0.07)",
    }}>
      <div className="flex items-start gap-1.5">
        <span className="mt-0.5"><Chk done={t.done} onClick={onToggle} size={13} /></span>
        <span className="flex-1 leading-snug" style={{
          fontSize: 11, color: t.done ? T.dim : T.ink,
          textDecoration: t.done ? "line-through" : "none", wordBreak: "break-word",
        }}>{t.text}</span>
      </div>
      <div className="flex items-center justify-between mt-1.5">
        <span className="f-caps" style={{ fontSize: 7.5, color: T.dim }}>{cat?.short || "—"}</span>
        <span className="flex gap-1.5 items-center">
          <button onClick={onStar} aria-label="Star as top four"
            className={t.star ? "" : "opacity-30 hover:opacity-100"}>
            <Star size={11} color={T.ink} fill={t.star ? T.ink : "none"} strokeWidth={1.5} />
          </button>
          <button onClick={onUnassign} aria-label="Send back to week pool" title="Back to pool"
            className="opacity-30 hover:opacity-100">
            <Undo2 size={11} color={T.ink} strokeWidth={1.5} />
          </button>
          <button onClick={onDel} aria-label="Delete task" className="opacity-30 hover:opacity-100">
            <X size={11} color={T.ink} strokeWidth={1.5} />
          </button>
        </span>
      </div>
    </div>
  );
}

/* "+ from pool" — pick an unscheduled week task for this day */
function FromPool({ pool, cats, onPick }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} disabled={pool.length === 0}
        className="f-caps text-left mt-2 hover:opacity-100"
        style={{ fontSize: 8, color: T.mut, opacity: pool.length ? 0.9 : 0.4, letterSpacing: "0.1em" }}>
        + From pool{pool.length ? ` (${pool.length})` : ""}
      </button>
    );
  }
  return (
    <div className="mt-2 rounded-lg p-1.5 flex flex-col gap-1"
      style={{ background: T.bg, boxShadow: "0 0 0 1px rgba(20,20,19,0.09), 0 8px 20px rgba(20,20,19,0.08)", maxHeight: 150, overflowY: "auto" }}>
      {pool.length === 0 && <span style={{ fontSize: 10, color: T.dim }}>pool is empty</span>}
      {pool.map(t => {
        const cat = cats.find(c => c.id === t.catId);
        return (
          <button key={t.id} onClick={() => onPick(t.id)}
            className="text-left rounded px-1.5 py-1 hover:opacity-70">
            <span className="f-caps mr-1.5" style={{ fontSize: 7, color: T.dim }}>{cat?.short}</span>
            <span style={{ fontSize: 10.5, color: T.ink }}>{t.text}</span>
          </button>
        );
      })}
      <button onClick={() => setOpen(false)} className="f-caps text-left px-1.5 pt-1"
        style={{ fontSize: 7.5, color: T.dim }}>Close</button>
    </div>
  );
}

/* add a task straight onto a day */
function AddTask({ cats, onAdd }) {
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState(cats[0]?.id);
  const [text, setText] = useState("");
  const submit = () => { if (!text.trim()) return; onAdd(cat, text.trim()); setText(""); };
  if (!open) return (
    <button onClick={() => setOpen(true)} className="f-caps text-left mt-1.5"
      style={{ fontSize: 8, color: T.mut, letterSpacing: "0.1em" }}>
      + Task
    </button>
  );
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex gap-2 flex-wrap">
        {cats.map(c => (
          <button key={c.id} onClick={() => setCat(c.id)}
            className="f-caps"
            style={{
              fontSize: 7.5, letterSpacing: "0.1em",
              color: cat === c.id ? T.ink : T.dim,
              borderBottom: cat === c.id ? `1px solid ${T.ink}` : "1px solid transparent",
              paddingBottom: 1,
            }}>{c.short}</button>
        ))}
      </div>
      <input autoFocus value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") submit(); if (e.key === "Escape") setOpen(false); }}
        placeholder="Task…"
        className="w-full bg-transparent"
        style={{ fontSize: 11, color: T.ink, border: "none", borderBottom: `1px solid ${T.line}`, paddingBottom: 3 }} />
      <div className="flex justify-between items-center">
        <button onClick={() => setOpen(false)} className="f-caps" style={{ fontSize: 7.5, color: T.dim }}>Close</button>
        <button onClick={submit} className="rounded-full px-2.5 py-1"
          style={{ fontSize: 9, fontWeight: 500, background: T.ink, color: T.bg }}>Add</button>
      </div>
    </div>
  );
}

/* add a task to the week pool */
function PoolAdd({ cats, onAdd }) {
  const [cat, setCat] = useState(cats[0]?.id);
  const [text, setText] = useState("");
  const submit = () => { if (!text.trim()) return; onAdd(cat, text.trim()); setText(""); };
  return (
    <div className="flex items-center gap-4 flex-wrap" style={{ borderTop: `1px solid ${T.line}` }}>
      <div className="flex gap-3 pt-3">
        {cats.map(c => (
          <button key={c.id} onClick={() => setCat(c.id)}
            className="f-caps"
            style={{
              fontSize: 8.5, letterSpacing: "0.12em",
              color: cat === c.id ? T.ink : T.dim,
              borderBottom: cat === c.id ? `1px solid ${T.ink}` : "1px solid transparent",
              paddingBottom: 2,
            }}>{c.short}</button>
        ))}
      </div>
      <input value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => e.key === "Enter" && submit()}
        placeholder="Add to the week…"
        className="flex-1 bg-transparent py-3"
        style={{ minWidth: 160, fontSize: 13, color: T.ink, border: "none" }} />
      <button onClick={submit} aria-label="Add" className="p-1 opacity-40 hover:opacity-100" style={{ color: T.ink }}>
        <Plus size={15} strokeWidth={1.5} />
      </button>
    </div>
  );
}
