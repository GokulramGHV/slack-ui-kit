import { describe, expect, it } from "vitest";
import { createSlackKit, MemoryCardStore, type CardEvent } from "../src/index.js";
import { textBoxBlockId } from "../src/components.js";
import { freeze } from "../src/lock.js";
import { buildPrompt } from "../src/openui/index.js";
import { fakeClient } from "./helpers/fake-client.js";

const target = { channel: "C1" };
/** The block_id the posted card gives the input with this action id (what Slack sends back in state.values). */
const blockIdOf = (client: any, id: string): string => {
  const find = (bs: any[]): string | undefined =>
    bs.flatMap((b) => (b.type === "container" ? [find(b.child_blocks ?? [])] : [b.element?.action_id === id ? b.block_id : undefined])).find(Boolean);
  const sent = [...client.calls].reverse().find((c: any) => c.args?.blocks && find(c.args.blocks));
  return (sent && find(sent.args.blocks)) ?? `b_${id}`;
};
const press = (ts: string, user: string, typed: Record<string, string | null | undefined>, actionId = "go", client?: any) => ({
  type: "block_actions",
  user: { id: user },
  channel: { id: "C1" },
  message: { ts },
  trigger_id: "t",
  state: {
    values: Object.fromEntries(
      Object.entries(typed).map(([id, value]) => [client ? blockIdOf(client, id) : `b_${id}`, { [id]: { type: "plain_text_input", value: value ?? null } }]),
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
  it("render an input block with a plain_text_input and no dispatch_action, above the button when written first", async () => {
    const { kit } = setup();
    const r = await kit.render(SRC);
    expect(r.blocks).toEqual([
      {
        type: "input",
        block_id: textBoxBlockId("$reason", "", "t"),
        optional: true,
        label: { type: "plain_text", text: "Reason for abandoning" },
        element: { type: "plain_text_input", action_id: "t", max_length: 3000, placeholder: { type: "plain_text", text: "Why?" } },
      },
      { type: "actions", elements: [expect.objectContaining({ type: "button", action_id: "go" })] },
    ]);
    expect((r.blocks[0] as any).dispatch_action).toBeUndefined();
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
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: "too slow" }, "go", client));
    expect(res.card.state.$reason).toBe("too slow");
    expect(res.card.state.$done).toBe("yes");
    expect(events).toHaveLength(1);
    expect(events[0]!.state).toMatchObject({ $reason: "too slow", $done: "yes" });
  });

  it("carries the text into a locking press and shows it in the lock summary", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: "not needed" }, "go", client));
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
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: null }, "go", client));
    expect(res.card.state.$reason).toBe("");
    expect(events[0]!.state).toMatchObject({ $reason: "", $done: "yes" });
  });

  it("clears an earlier value when the user empties the box before pressing", async () => {
    const { kit, client } = setup();
    const src = SRC.replace('$reason = ""', '$reason = "old"');
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, press(ts, "U1", { t: "" }, "go", client));
    expect(res.card.state.$reason).toBe("");
  });

  it("a user who may press but not change inputs does not get their text applied", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, {
      owner: "U1",
      placeholder: false,
      access: { buttons: "anyone", inputs: "owner" },
    });
    const res: any = await kit.handleAction(client, press(ts, "U2", { t: "sneaky" }, "go", client));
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
    const other: any = await kit.handleAction(client, press(ts, "U2", { el_0: "nope" }, "el_1", client));
    expect(other.card.state.$reason).toBe("");
    const named: any = await kit.handleAction(client, press(ts, "U9ABC", { el_0: "yes please" }, "el_1", client));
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
    const res: any = await kit.handleAction(client, press(ts, "U1", { [boxId]: "ternary ok" }, "go", client));
    expect(res.card.state.$reason).toBe("ternary ok");
    expect(res.card.state.$done).toBe("yes");
  });

  it("a long typed text keeps the lock summary sections within Slack's 3000 characters", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false });
    await kit.handleAction(client, press(ts, "U1", { t: "<".repeat(3000) }, "go", client));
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
    const res: any = await kit.handleAction(client, press(ts, "U1", { n: "<!channel>" }, button, client));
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
    const res: any = await kit.handleAction(client, press(ts, "U1", { [ids[0]!]: "one", [ids[1]!]: "two" }, button, client));
    expect(res.card.state).toMatchObject({ $a: "one", $b: "two", $done: "yes" });
  });

  const FLIP = `$phase = "a"
$x = ""
$y = ""
$done = ""
root = Root([row])
row = $phase == "a" ? Actions([TextInput("X", $x), go]) : Actions([TextInput("Y", $y), go])
go = Button("Go", Action([@Set($done, "yes")]))`;

  it("drops text typed in a box that the bot redrew as another variable; the button still runs", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, FLIP, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const controls = Object.entries((await kit.render(FLIP)).controls);
    const box = controls.find(([, k]) => k === "input")![0];
    const button = controls.find(([, k]) => k === "button")![0];
    const typedInX = press(ts, "U1", { [box]: "meant for X" }, button, client); // block ids as the user saw them
    await kit.updateCard(client, "C1", ts, { data: { phase: "b" }, replaceKeys: [] });
    const res: any = await kit.handleAction(client, typedInX);
    expect(res.decision.type).toBe("apply");
    expect(res.card.state.$done).toBe("yes");
    expect(res.card.state.$y).toBe("");
    expect(res.card.state.$x).toBe("");
  });

  it("keeps working when the same box is redrawn with the same variable and value", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, FLIP, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const controls = Object.entries((await kit.render(FLIP)).controls);
    const box = controls.find(([, k]) => k === "input")![0];
    const button = controls.find(([, k]) => k === "button")![0];
    const typed = press(ts, "U1", { [box]: "still here" }, button, client);
    await kit.updateCard(client, "C1", ts, { data: { done: "" }, replaceKeys: [] });
    const res: any = await kit.handleAction(client, typed);
    expect(res.card.state.$x).toBe("still here");
  });

  it("a box the bot reset gets a new block_id, so old typed text is not applied", async () => {
    const { kit, client } = setup();
    const src = FLIP.replace('$x = ""', '$x = "old"');
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const controls = Object.entries((await kit.render(src)).controls);
    const box = controls.find(([, k]) => k === "input")![0];
    const button = controls.find(([, k]) => k === "button")![0];
    const typed = press(ts, "U1", { [box]: "stale" }, button, client);
    await kit.updateCard(client, "C1", ts, { data: { x: "" }, replaceKeys: [] });
    const res: any = await kit.handleAction(client, typed);
    expect(res.card.state.$x).toBe("");
  });

  it("clips lock summaries outside <...> tokens and surrogate pairs", () => {
    const el = (value: string) => ({ type: "plain_text_input", action_id: "a", initial_value: value });
    const wide = freeze([{ type: "input", label: { type: "plain_text", text: "L" }, element: { type: "users_select", action_id: "u", initial_user: "U1" } }]);
    expect(wide[0]!.text.text).toContain("<@U1>");
    for (const value of ["😀".repeat(2000), "x".repeat(2985) + "&amp;&amp;&amp;"]) {
      const [b] = freeze([{ type: "input", label: { type: "plain_text", text: "L" }, element: el(value) }]);
      const t: string = b!.text.text;
      expect(t.length).toBeLessThanOrEqual(3000);
      expect(t).not.toMatch(/[\uD800-\uDBFF]…$/);
      expect(t).not.toMatch(/&[a-z]*…$/);
    }
  });

  it("keeps the order written: inputs before buttons render above them, inputs after render below", async () => {
    const { kit } = setup();
    const kinds = (r: any) => r.blocks.map((b: any) => (b.type === "actions" ? `actions:${b.elements.map((e: any) => e.type).join("+")}` : b.element.type));
    const src = (row: string) => `$t = ""\n$n = 1\n$d = ""\nroot = Root([Actions([${row}])])`;
    const go = 'Button("Go", Action([@Set($d, "y")]))';
    const stop = 'Button("Stop", Action([@Set($d, "n")]))';
    expect(kinds(await kit.render(src(`TextArea("T", $t), ${go}, ${stop}`)))).toEqual(["plain_text_input", "actions:button+button"]);
    expect(kinds(await kit.render(src(`${go}, ${stop}, TextArea("T", $t)`)))).toEqual(["actions:button+button", "plain_text_input"]);
    expect(kinds(await kit.render(src(`${go}, TextInput("T", $t), ${stop}`)))).toEqual(["actions:button", "plain_text_input", "actions:button"]);
    expect(kinds(await kit.render(src(`NumberInput("N", $n), TextInput("T", $t), ${go}`)))).toEqual(["number_input", "plain_text_input", "actions:button"]);
  });

  it("keeps a text box's block_id the same across renders of the same card", async () => {
    const { kit } = setup();
    const src = `$t = ""\n$d = ""\nroot = Root([Actions([TextInput("T", $t), Button("Go", Action([@Set($d, "y")]))])])`;
    const a: any = await kit.render(src);
    const b: any = await kit.render(src);
    expect(a.blocks[0].block_id).toMatch(/^tb_/);
    expect(a.blocks[0].block_id).toBe(b.blocks[0].block_id);
  });

  const idsOf = async (kit: any, src: string) => {
    const r: any = await kit.render(src);
    const els = r.blocks.flatMap((b: any) => (b.type === "actions" ? b.elements : b.element ? [b.element] : []));
    return {
      box: els.find((e: any) => e.type === "plain_text_input")?.action_id as string,
      radio: els.find((e: any) => e.type === "radio_buttons")?.action_id as string,
      button: (Object.entries(r.controls).find(([, k]) => k === "button") as any)[0] as string,
    };
  };

  it("text typed after a refused press (redraw) is still carried", async () => {
    const { kit, client } = setup();
    const src = `$who = ""\n$reason = ""\n$done = ""
root = Root([Actions([TextInput("Reason", $reason), Button("Go", Action([@Set($done, "yes")]))]), Radio("Who", $who, [Option("a", "A")])])`;
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false, required: [["who"]] });
    const { box, radio, button } = await idsOf(kit, src);
    const first: any = await kit.handleAction(client, press(ts, "U1", { [box]: "" }, button, client));
    expect(first.card.locked).toBeUndefined(); // refused: who is missing, so the card is redrawn
    expect(client.calls.some((c) => c.method === "chat.update")).toBe(true);
    await kit.handleAction(client, { type: "block_actions", user: { id: "U1" }, channel: { id: "C1" }, message: { ts }, trigger_id: "t", actions: [{ type: "radio_buttons", action_id: radio, selected_option: { value: "a" } }] });
    const res: any = await kit.handleAction(client, press(ts, "U1", { [box]: "my reason" }, button, client));
    expect(res.card.state.$reason).toBe("my reason");
    expect(res.card.locked).toBeTruthy();
  });

  it("two boxes on one variable get distinct block_ids and each press carries the right one", async () => {
    const { kit, client } = setup();
    const src = `$t = ""\n$d = ""\nroot = Root([Actions([TextInput("One", $t), TextArea("Two", $t), Button("Go", Action([@Set($d, "y")]))])])`;
    const r: any = await kit.render(src);
    const ids = r.blocks.filter((b: any) => b.type === "input").map((b: any) => b.block_id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const els = r.blocks.filter((b: any) => b.type === "input").map((b: any) => b.element.action_id);
    const button = (Object.entries(r.controls).find(([, k]) => k === "button") as any)[0];
    const res: any = await kit.handleAction(client, press(ts, "U1", { [els[0]]: "first", [els[1]]: "second" }, button, client));
    expect(["first", "second"]).toContain(res.card.state.$t);
    const only: any = await kit.handleAction(client, press(ts, "U1", { [els[1]]: "second only" }, button, client));
    expect(only.card.state.$t).toBe("second only");
  });

  it("a card stored before text boxes had block_ids still takes typed text (type check only)", async () => {
    const store = new MemoryCardStore();
    const { kit, client } = setup({ store });
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false, access: { lock: "never" } });
    const card: any = (await store.get("C1", ts))!;
    const strip = (bs: any[]): any[] => bs.map((b) => { const { block_id: _b, ...rest } = b; return rest; });
    expect(JSON.stringify(card.blocks)).toContain("tb_");
    expect(await store.put({ ...card, blocks: strip(card.blocks) }, card.version)).toBe(true);
    expect(JSON.stringify((await store.get("C1", ts))!.blocks)).not.toContain("tb_");
    const payload = press(ts, "U1", { t: "old card" }, "go"); // Slack's own random block id, no tb_
    const res: any = await kit.handleAction(client, payload);
    expect(res.card.state.$reason).toBe("old card");
  });
});
