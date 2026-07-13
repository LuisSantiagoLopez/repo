import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, cleanup } from "@testing-library/react";

const h = vi.hoisted(() => ({ current: null }));
vi.mock("../src/lib/supabase.js", () => ({ get supabase() { return h.current; } }));

function makeSupabase({ session = { user: { id: "user-1" } }, row = null } = {}) {
  const calls = { upserts: [], deletes: 0, signIns: [] };
  return {
    _calls: calls,
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      getUser: async () => ({ data: { user: { id: "user-1" } } }),
      signInWithPassword: async (c) => { calls.signIns.push(c); return c.password === "good" ? { error: null } : { error: { message: "Invalid login credentials" } }; },
      signOut: async () => ({}),
    },
    from: () => ({
      select: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
      upsert: async (p) => { calls.upserts.push(p); return { error: null }; },
      delete: () => ({ eq: async () => { calls.deletes += 1; return { error: null }; } }),
    }),
  };
}

import App from "../src/App.jsx";
import Scoreboard from "../src/Scoreboard.jsx";

const DOW = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const todayIdx = (new Date().getDay() + 6) % 7;
const weekMon = (() => { const x = new Date(); x.setDate(x.getDate() - todayIdx); return x; })();
const dayNum = (i) => { const d = new Date(weekMon); d.setDate(d.getDate() + i); return d.getDate(); };

const gradeOfTile = (label) => {
  const tile = screen.getAllByText(label, { selector: "div" })[0].parentElement;
  return within(tile).getAllByText(/^\d+$|^—$/)[0].textContent;
};

async function renderBoard(opts) {
  h.current = makeSupabase(opts);
  render(<Scoreboard onSignOut={() => {}} />);
  await screen.findByText("The four");
}

/* set the WEEK priority for the first category (HF) */
async function setWeekPrio(text, target) {
  fireEvent.click(screen.getAllByText("+ Set")[2]); // Q, M, W -> index 2 is the week cell of row 1
  fireEvent.change(screen.getByPlaceholderText("The one thing"), { target: { value: text } });
  if (target) fireEvent.change(screen.getByPlaceholderText("target"), { target: { value: String(target) } });
  fireEvent.click(screen.getByText("Save"));
  await screen.findByText(text);
}

const addPoolTask = async (text) => {
  const input = screen.getByPlaceholderText("Add to the week…");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText(text);
};

/* the subtask drawer is collapsed until the row is expanded */
const openSubs = async () => {
  fireEvent.click(screen.getByLabelText("Show subtasks"));
  await screen.findByLabelText("Add subtask");
};
const addSub = async (text) => {
  const inp = screen.getByLabelText("Add subtask");
  fireEvent.change(inp, { target: { value: text } });
  fireEvent.keyDown(inp, { key: "Enter" });
  await screen.findByText(text);
};

afterEach(() => cleanup());
beforeEach(() => { h.current = makeSupabase(); });

/* ---------------- auth ---------------- */
describe("auth", () => {
  it("signs in through supabase and surfaces errors", async () => {
    h.current = makeSupabase({ session: null });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "santi@test.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "bad" } });
    fireEvent.click(screen.getByText("Enter"));
    await screen.findByText("Invalid login credentials");
    expect(h.current._calls.signIns[0]).toEqual({ email: "santi@test.com", password: "bad" });
  });

  it("renders the board with a session", async () => {
    h.current = makeSupabase();
    render(<App />);
    await screen.findByText("The four");
    expect(screen.getByText("Legend")).toBeInTheDocument();
  });
});

/* ---------------- week priorities auto-schedule onto days ---------------- */
describe("the four → days (70%)", () => {
  it("scheduling a week priority puts it on that day and it carries the day grade", async () => {
    await renderBoard();
    await setWeekPrio("Ship attribution");

    // schedule it on today
    fireEvent.click(screen.getByLabelText(`Schedule ${DOW[todayIdx]} ${dayNum(todayIdx)}`));

    // it now appears in today's column under "The four"
    await waitFor(() => expect(screen.getAllByText("Ship attribution").length).toBe(2)); // board cell + day card
    expect(screen.getAllByText("The four 1/4").length).toBe(1);

    // day grade is 0 (scheduled, not done) — pure 70% bucket
    await waitFor(() => expect(gradeOfTile("Day")).toBe("0"));

    // check it off in the day column
    const marks = screen.getAllByLabelText("Mark done");
    fireEvent.click(marks[marks.length - 1]);
    await waitFor(() => expect(gradeOfTile("Day")).toBe("100"));
    expect(gradeOfTile("Week")).toBe("100");
  });

  it("a numeric week priority tracks how many days it was done (gym 3x)", async () => {
    await renderBoard();
    await setWeekPrio("Gym", 3);

    fireEvent.click(screen.getByLabelText(`Schedule ${DOW[0]} ${dayNum(0)}`));
    fireEvent.click(screen.getByLabelText(`Schedule ${DOW[2]} ${dayNum(2)}`));
    fireEvent.click(screen.getByLabelText(`Schedule ${DOW[4]} ${dayNum(4)}`));
    await waitFor(() => expect(screen.getByText("0/3 days")).toBeInTheDocument());

    // complete two of the three
    const marks = screen.getAllByLabelText("Mark done");
    fireEvent.click(marks[marks.length - 3]);
    fireEvent.click(screen.getAllByLabelText("Mark done").at(-2));

    await waitFor(() => expect(screen.getByText("2/3 days")).toBeInTheDocument());
    // week priority completion 2/3 = .667 -> week grade (no rest tasks) = 67
    await waitFor(() => expect(gradeOfTile("Week")).toBe("67"));
  });

  it("day mixes 70% priorities with 30% rest tasks", async () => {
    await renderBoard();
    await setWeekPrio("Ship attribution");
    fireEvent.click(screen.getByLabelText(`Schedule ${DOW[todayIdx]} ${dayNum(todayIdx)}`));

    // add a rest task to today, leave it undone -> 0.7*0 + 0.3*0 = 0
    await addPoolTask("Reply to Keren");
    fireEvent.click(screen.getByLabelText(`Move to ${DOW[todayIdx]} ${dayNum(todayIdx)}`));
    await waitFor(() => expect(gradeOfTile("Day")).toBe("0"));

    // complete only the rest task -> 30
    const marks = screen.getAllByLabelText("Mark done");
    fireEvent.click(marks[marks.length - 1]);
    await waitFor(() => expect(gradeOfTile("Day")).toBe("30"));
  });
});

/* ---------------- subtasks ---------------- */
describe("subtasks", () => {
  it("gives partial credit and completes the parent when all subs are done", async () => {
    await renderBoard();
    await addPoolTask("Ironclad integration");
    await openSubs();
    await addSub("Map fields");
    await addSub("Test upload");

    // two subs, none done -> parent shows 0/2 and is not complete
    expect(screen.getByText("0/2")).toBeInTheDocument();

    fireEvent.click(screen.getAllByLabelText("Toggle subtask")[0]);
    fireEvent.click(screen.getAllByLabelText("Toggle subtask")[1]);
    // all subs done -> parent auto-completes
    await waitFor(() => expect(screen.getByText("2/2")).toBeInTheDocument());
    await waitFor(() => expect(gradeOfTile("Week")).toBe("100"));
  });

  it("subtask completion drives the week grade fractionally", async () => {
    await renderBoard();
    await addPoolTask("Ironclad integration");
    await openSubs();
    await addSub("Map fields");
    await addSub("Test upload");
    await waitFor(() => expect(screen.getByText("0/2")).toBeInTheDocument());
    // no priorities set -> week = 100% rest bucket = task comp = 0
    await waitFor(() => expect(gradeOfTile("Week")).toBe("0"));

    // tick one subtask -> task comp 0.5 -> week 50
    fireEvent.click(screen.getAllByLabelText("Toggle subtask")[0]);
    await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
    await waitFor(() => expect(gradeOfTile("Week")).toBe("50"));

    // tick the second -> parent auto-completes -> 100
    fireEvent.click(screen.getAllByLabelText("Toggle subtask")[1]);
    await waitFor(() => expect(gradeOfTile("Week")).toBe("100"));
  });
});

/* ---------------- duplicate across days ---------------- */
describe("duplicate a task across days", () => {
  it("copy mode puts a fresh copy on each day tapped, subtasks reset", async () => {
    await renderBoard();
    await addPoolTask("Gym session");
    await openSubs();
    await addSub("Legs");
    fireEvent.click(screen.getAllByLabelText("Toggle subtask")[0]); // done on the original
    await waitFor(() => expect(screen.getByText("1/1")).toBeInTheDocument());

    // enter copy mode, tap Mon and Wed
    fireEvent.click(screen.getByLabelText("Copy to days"));
    await screen.findByText("copy mode — tap days to duplicate");
    fireEvent.click(screen.getByLabelText(`Copy to ${DOW[0]} ${dayNum(0)}`));
    fireEvent.click(screen.getByLabelText(`Copy to ${DOW[2]} ${dayNum(2)}`));

    // original stays in the pool, two copies now exist
    await waitFor(() => expect(screen.getAllByText("Gym session").length).toBe(3));
    // copies start undone: 0/1 badges appear
    await waitFor(() => expect(screen.getAllByText("0/1").length).toBe(2));
    // week now has 3 tasks
    expect(screen.getByText(/3 tasks/)).toBeInTheDocument();
  });
});

/* ---------------- persistence ---------------- */
describe("persistence", () => {
  it("upserts plan + config under the user id", async () => {
    await renderBoard();
    await addPoolTask("Persist me");
    await waitFor(() => expect(h.current._calls.upserts.length).toBeGreaterThan(0), { timeout: 3000 });
    const last = h.current._calls.upserts.at(-1);
    expect(last.user_id).toBe("user-1");
    expect(JSON.stringify(last.plan)).toContain("Persist me");
    expect(last.config.cats).toHaveLength(4);
  });

  it("hydrates and migrates old rows (no days/doneOn/subs)", async () => {
    const wk = (() => { const d = new Date(weekMon); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; })();
    const row = {
      config: { cats: [
        { id: "hf", name: "Chamba", short: "HF" },
        { id: "net", name: "Red", short: "NET" },
        { id: "base", name: "Base", short: "BASE" },
        { id: "cal", name: "Cal", short: "CAL" },
      ], qEnd: "2026-09-30" },
      plan: {
        quarter: { prio: {}, extras: [{ id: "x1", text: "Saved extra", done: true }] },
        months: {},
        weeks: { [wk]: { prio: { hf: { text: "Old prio", target: 0 } }, tasks: [{ id: "t1", catId: "hf", text: "Old task", done: false, day: null }] } },
      },
    };
    await renderBoard({ row });
    expect(screen.getByText("Chamba")).toBeInTheDocument();
    expect(screen.getByText("Saved extra")).toBeInTheDocument();
    expect(screen.getByText("Old prio")).toBeInTheDocument();
    expect(screen.getByText("Old task")).toBeInTheDocument();
    expect(gradeOfTile("Quarter")).toBe("100");
    // migrated prio has no days -> shows the flat checkbox path, week = 70%*0 + 30%*0 = 0
    await waitFor(() => expect(gradeOfTile("Week")).toBe("0"));
  });

  it("reset clears the row and restores defaults", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const row = {
      config: { cats: [
        { id: "hf", name: "Chamba", short: "HF" },
        { id: "net", name: "Red", short: "NET" },
        { id: "base", name: "Base", short: "BASE" },
        { id: "cal", name: "Cal", short: "CAL" },
      ], qEnd: "2026-09-30" },
      plan: { quarter: { prio: {}, extras: [] }, months: {}, weeks: {} },
    };
    await renderBoard({ row });
    fireEvent.click(screen.getByLabelText("Settings"));
    fireEvent.click(screen.getByText("Reset"));
    await screen.findByText("Higgsfield — work");
    expect(h.current._calls.deletes).toBe(1);
    expect(screen.queryByText("Chamba")).not.toBeInTheDocument();
  });
});
