import { describe, expect, it } from "vitest";
import { createSlackKit, type CardEvent } from "../src/index.js";
import { freeze } from "../src/lock.js";
import { buildPrompt } from "../src/openui/index.js";
import { fakeClient } from "./helpers/fake-client.js";

const target = { channel: "C1" };
const press = (ts: string, user: string, typed: Record<string, string | null | undefined>, actionId = "go") => ({
  type: "block_actions",
  user: { id: user },
  channel: { id: "C1" },
  message: { ts },
  trigger_id: "t",
  state: {
    values: Object.fromEntries(
      Object.entries(typed).map(([id, value]) => [`b_${id}`, { [id]: { type: "plain_text_input", value: value ?? null } }]),
    ),
  },
  actions: [{ type: "button", action_id: actionId, text: { type: "plain_text", text: "Abandon" }, value: "x" }],
});

function setup(o: Parameters<typeof createSlackKit>[0] = {}) {
  const events: CardEvent[] = [];
  const kit = createSlackKit({ quiet: true, onEvent: (e) => void events.push(e), ...o });
  return { kit, events, client: fakeClient() };
}

const SRC = `$reason = ""
$done = ""
root = Root([a])
a = Actions([t, go])
t = TextInput("Reason for abandoning", $reason, "Why?")
go = Button("Abandon", Action([@Set($done, "yes")]))`;

describe("TextInput and TextArea in Actions", () => {
  it("render an input block with a plain_text_input and no dispatch_action, after the button row", async () => {
    const { kit } = setup();
    const r = await kit.render(SRC);
    expect(r.blocks).toEqual([
      { type: "actions", elements: [expect.objectContaining({ type: "button", action_id: "go" })] },
      {
        type: "input",
        optional: true,
        label: { type: "plain_text", text: "Reason for abandoning" },
        element: { type: "plain_text_input", action_id: "t", max_length: 3000, placeholder: { type: "plain_text", text: "Why?" } },
      },
    ]);
    expect((r.blocks[1] as any).dispatch_action).toBeUndefined();
    expect(r.controls).toMatchObject({ t: "input", go: "button" });
  });

  it("TextArea is multiline; a start value, max length and long placeholder are honoured", async () => {
    const { kit } = setup();
    const long = "p".repeat(400);
    const r = await kit.render(`$why = "abcdefghij"\nroot = Root([Actions([TextArea("Why", $why, "${long}", 5)])])`);
    const el = (r.blocks[0] as any).element;
    expect(el.multiline).toBe(true);
    expect(el.max_length).toBe(5);
    expect(el.initial_value).toBe("abcde");
    expect(el.placeholder.text.length).toBeLessThanOrEqual(150);
  });

  it("caps max_length at Slack's 3000 and ignores a bad one", async () => {
    const { kit } = setup();
    const a: any = await kit.render(`$w = ""\nroot = Root([Actions([TextInput("W", $w, null, 99999)])])`);
    expect(a.blocks[0].element.max_length).toBe(3000);
    const b: any = await kit.render(`$w = ""\nroot = Root([Actions([TextInput("W", $w, null, 0)])])`);
    expect(b.blocks[0].element.max_length).toBe(3000);
  });

  it("is taught to the model and still works in a Form", async () => {
    const { kit } = setup();
    expect(buildPrompt(kit.library)).toContain("TextInput(label, $var, placeholder?, maxLength?)");
    const r = await kit.render(`$n = "a"\nroot = Root([Form("Name", "Save", [TextInput("Name", $n)])])`);
    expect(Object.values(r.forms)[0]!.fields[0]).toMatchObject({ kind: "text", initial: "a" });
  });

  it("typing sends no event of its own: a press carries the typed text into state and the event", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false, access: { default: "anyone", lock: "never" } });
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: "too slow" }));
    expect(res.card.state.$reason).toBe("too slow");
    expect(res.card.state.$done).toBe("yes");
    expect(events).toHaveLength(1);
    expect(events[0]!.state).toMatchObject({ $reason: "too slow", $done: "yes" });
  });

  it("carries the text into a locking press and shows it in the lock summary", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: "not needed" }));
    await new Promise((r) => setTimeout(r, 0));
    expect(res.card.state.$reason).toBe("not needed");
    expect(res.card.locked).toBeTruthy();
    expect(events[0]!.state).toMatchObject({ $reason: "not needed" });
    const update = client.calls.filter((c) => c.method === "chat.update").pop()!.args;
    expect(JSON.stringify(update.blocks)).toContain("not needed");
  });

  it("an empty box (Slack sends null) saves an empty string", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: null }));
    expect(res.card.state.$reason).toBe("");
    expect(events[0]!.state).toMatchObject({ $reason: "", $done: "yes" });
  });

  it("clears an earlier value when the user empties the box before pressing", async () => {
    const { kit, client } = setup();
    const src = SRC.replace('$reason = ""', '$reason = "old"');
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: "" }));
    expect(res.card.state.$reason).toBe("");
  });

  it("a user who may press but not change inputs does not get their text applied", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, {
      owner: "U1",
      placeholder: false,
      access: { buttons: "anyone", inputs: "owner" },
    });
    const res: any = await kit.handleAction(client, press(ts, "U2", { t: "sneaky" }));
    expect(res.decision.type).toBe("apply");
    expect(res.card.state.$reason).toBe("");
    expect(res.card.state.$done).toBe("yes");
    expect(events[0]!.state).toMatchObject({ $reason: "" });
  });

  it("stateUser rule: only the named user's text is taken", async () => {
    const { kit, client } = setup();
    const src = `$reason = ""\n$who = "U9ABC"\n$done = ""\nroot = Root([Actions([TextInput("R", $reason), Button("Go", Action([@Set($done, "yes")]), "primary", false, "go")])])`;
    const { ts } = await kit.postCard(client, target, src, {
      owner: "U1",
      placeholder: false,
      trusted: true,
      access: { buttons: "anyone", inputs: { stateUser: "who" }, lock: "never" },
    } as any);
    const other: any = await kit.handleAction(client, press(ts, "U2", { el_0: "nope" }, "el_1"));
    expect(other.card.state.$reason).toBe("");
    const named: any = await kit.handleAction(client, press(ts, "U9ABC", { el_0: "yes please" }, "el_1"));
    expect(named.card.state.$reason).toBe("yes please");
  });

  it("works when the row is chosen by a ternary (tagged button ids) and the box is named", async () => {
    const { kit, client } = setup();
    const src = `$phase = "ready"
$reason = ""
$done = ""
root = Root([row])
row = $phase == "ready" ? Actions([why, go]) : Actions([go])
why = TextInput("Reason", $reason)
go = Button("Abandon", Action([@Set($done, "yes")]))`;
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const card: any = await (kit as any).store?.get?.("C1", ts);
    const boxId = Object.entries(card?.controls ?? {}).find(([, k]) => k === "input")?.[0] ?? "why";
    const res: any = await kit.handleAction(client, press(ts, "U1", { [boxId]: "ternary ok" }));
    expect(res.card.state.$reason).toBe("ternary ok");
    expect(res.card.state.$done).toBe("yes");
  });

  it("a long typed text keeps the lock summary sections within Slack's 3000 characters", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false });
    await kit.handleAction(client, press(ts, "U1", { t: "<".repeat(3000) }));
    await new Promise((r) => setTimeout(r, 0));
    const update = client.calls.filter((c) => c.method === "chat.update").pop()!.args;
    const sections = update.blocks.filter((b: any) => b.type === "section");
    expect(sections.length).toBeGreaterThan(0);
    for (const b of sections) expect(b.text.text.length).toBeLessThanOrEqual(3000);
    const summary = sections.find((b: any) => b.text.text.includes("&lt;"))!.text.text;
    expect(summary.endsWith("&lt;…")).toBe(true);
  });

  it("freeze clips every input summary and never cuts inside an escape", () => {
    const el = (value: string) => ({ type: "plain_text_input", action_id: "a", initial_value: value });
    for (const value of ["x".repeat(3000), "<".repeat(3000), "a&".repeat(1600), "y".repeat(5000)]) {
      const frozen = freeze([
        { type: "input", label: { type: "plain_text", text: "L".repeat(2000) }, element: el(value) },
        { type: "actions", elements: [{ ...el(value), placeholder: { type: "plain_text", text: "P" } }, { ...el(value), placeholder: { type: "plain_text", text: "Q" } }] },
      ]);
      for (const b of frozen) {
        expect(b.text.text.length).toBeLessThanOrEqual(3000);
        expect(b.text.text).not.toMatch(/&(l|lt|g|gt|a|am|amp)…/);
      }
    }
  });

  it("ignores typed text for an id that is another kind of control in the current render", async () => {
    const { kit, client } = setup();
    const src = `$n = 3\n$done = ""\nroot = Root([Actions([NumberInput("Points", $n), Button("Go", Action([@Set($done, "yes")]))])])`;
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const button = Object.entries((await kit.render(src)).controls).find(([, k]) => k === "button")![0];
    const res: any = await kit.handleAction(client, press(ts, "U1", { n: "<!channel>" }, button));
    expect(res.decision.type).toBe("apply");
    expect(res.card.state.$n).toBe(3);
    expect(res.card.state.$done).toBe("yes");
  });

  it("applies several boxes by variable, so one apply cannot shift the next", async () => {
    const { kit, client } = setup();
    const src = `$a = ""\n$b = ""\n$done = ""\nroot = Root([Actions([TextInput("A", $a), TextInput("B", $b), Button("Go", Action([@Set($done, "yes")]))])])`;
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const controls = Object.entries((await kit.render(src)).controls);
    const ids = controls.filter(([, k]) => k === "input").map(([id]) => id);
    const button = controls.find(([, k]) => k === "button")![0];
    expect(ids).toHaveLength(2);
    const res: any = await kit.handleAction(client, press(ts, "U1", { [ids[0]!]: "one", [ids[1]!]: "two" }, button));
    expect(res.card.state).toMatchObject({ $a: "one", $b: "two", $done: "yes" });
  });
});
