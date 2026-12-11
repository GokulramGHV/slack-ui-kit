import { describe, expect, it } from "vitest";
import { withKitComponents } from "../src/components.js";
import { createSlackKit, type CardEvent } from "../src/index.js";
import { decide } from "../src/decide.js";
import { formModal, splitText } from "../src/modal.js";
import { createCardEngine, extendLibrary } from "../src/openui/index.js";
import { buildPrompt } from "../src/openui/index.js";
import { MemoryCardStore } from "../src/store.js";
import { fakeClient } from "./helpers/fake-client.js";

const engine = createCardEngine(extendLibrary(withKitComponents()), { quiet: true });
const target = { channel: "C1" };
const act = (ts: string, user: string, action: Record<string, unknown>) => ({
  type: "block_actions",
  user: { id: user },
  channel: { id: "C1" },
  message: { ts },
  trigger_id: "t",
  actions: [action],
});
const press = (id: string) => ({ type: "button", action_id: id, text: { type: "plain_text", text: "x" } });

function setup(o: Parameters<typeof createSlackKit>[0] = {}) {
  const events: CardEvent[] = [];
  const store = new MemoryCardStore();
  const kit = createSlackKit({ quiet: true, store, onEvent: (e) => void events.push(e), ...o });
  return { kit, store, events, client: fakeClient() };
}
const opened = (client: ReturnType<typeof fakeClient>) => client.calls.filter((c) => c.method === "views.open").map((c) => c.args.view);

describe("Details render", () => {
  it("is a plain button in an Actions row, with a form-like read-only spec", async () => {
    const r = await engine.renderState(`root = Root([Actions([Button("Go"), Details("More", "Draft", "full text")])])`, {});
    const row = (r.output[0] as any).elements;
    expect(row.map((e: any) => e.text.text)).toEqual(["Go", "More"]);
    expect(row[1].type).toBe("button");
    expect(row[1].style).toBeUndefined();
    const id = row[1].action_id as string;
    expect(id).toMatch(/^form:/);
    const spec: any = r.forms[id.slice(5)];
    expect(spec).toMatchObject({ title: "Draft", body: "full text", readOnly: true, fields: [] });
  });

  it("works inside a Container and gives each @Each item its own id and body", async () => {
    const src = `$items = [{n: "one", t: "text one"}, {n: "two", t: "text two"}]
root = Root([@Each($items, "i", Container(i.n, [Actions([Details("Details", i.n, i.t)])]))])`;
    const r = await engine.renderState(src, {});
    const ids = (r.output as any[]).map((c) => c.child_blocks[0].elements[0].action_id);
    expect(new Set(ids).size).toBe(2);
    expect(ids.map((i: string) => (r.forms[i.slice(5)] as any).body)).toEqual(["text one", "text two"]);
    expect(Object.values(r.forms).every((s: any) => s.readOnly)).toBe(true);
  });

  it("keeps its statement name as id through a ternary", async () => {
    const src = `$a = "x"
root = Root([$a == "x" ? Actions([d]) : Actions([Button("n"), d])])
d = Details("More", "T", "body")`;
    const r = await engine.renderState(src, { $a: "x" });
    expect((r.output[0] as any).elements[0].action_id).toBe("form:d");
    expect(Object.keys(r.forms)).toEqual(["d"]);
  });

  it("is taught to the model", () => {
    const p = buildPrompt(setup().kit.library);
    expect(p).toContain("Details(");
    expect(p).toContain("read-only");
  });
});

describe("Details modal", () => {
  const spec = (title: string, body: string): any => ({ title, body, readOnly: true, submit: "", fields: [] });

  it("has a cut title, Close, no submit, no inputs and no callback", () => {
    const v = formModal(spec("A very long modal title that goes on", "hello"), "meta", "cb");
    expect(v.title.text).toHaveLength(24);
    expect(v.title.text.endsWith("…")).toBe(true);
    expect(v.close.text).toBe("Close");
    expect(v.submit).toBeUndefined();
    expect(v.callback_id).toBeUndefined();
    expect(v.private_metadata).toBeUndefined();
    expect(v.blocks).toEqual([{ type: "section", text: { type: "mrkdwn", text: "hello" } }]);
  });

  it("says No details. for an empty body, and falls back to Details for an empty title", () => {
    const v = formModal(spec("", "  \n "), "m", "cb");
    expect(v.title.text).toBe("Details");
    expect(v.blocks).toEqual([{ type: "section", text: { type: "mrkdwn", text: "No details." } }]);
  });

  it("splits at a blank line, then a newline, then a space, within 3000 characters", () => {
    const para = (c: string, n: number) => c.repeat(n);
    const blank = splitText(`${para("a", 2000)}\n\n${para("b", 2000)}`);
    expect(blank).toEqual([para("a", 2000), para("b", 2000)]);
    const nl = splitText(`${para("a", 2000)}\n${para("b", 2000)}`);
    expect(nl).toEqual([para("a", 2000), para("b", 2000)]);
    const words = splitText(`${para("a", 2990)} ${para("b", 100)}`);
    expect(words).toEqual([para("a", 2990), para("b", 100)]);
    const solid = splitText("z".repeat(7000));
    expect(solid.map((s) => s.length)).toEqual([3000, 3000, 1000]);
    for (const s of [...blank, ...nl, ...words, ...solid]) expect(s.length).toBeLessThanOrEqual(3000);
  });

  it("does not split a surrogate pair", () => {
    const parts = splitText("😀".repeat(2000)); // 4000 UTF-16 units, no spaces
    expect(parts.join("")).toBe("😀".repeat(2000));
    expect(parts.every((p) => !/[\ud800-\udbff]$/.test(p) && !/^[\udc00-\udfff]/.test(p))).toBe(true);
  });

  it("holds at most 100 blocks and ends with the cut note", () => {
    const body = Array.from({ length: 150 }, (_, i) => `${String(i).padStart(4, "0")} ${"x".repeat(2990)}`).join("\n\n");
    const v = formModal(spec("T", body), "m", "cb");
    expect(v.blocks).toHaveLength(100);
    expect(v.blocks[99]).toEqual({ type: "context", elements: [{ type: "mrkdwn", text: "Text cut, see the ticket for the rest." }] });
    expect(v.blocks[98].type).toBe("section");
    const exact = formModal(spec("T", Array.from({ length: 100 }, () => "y".repeat(2990)).join("\n\n")), "m", "cb");
    expect(exact.blocks).toHaveLength(100);
    expect(exact.blocks.every((b: any) => b.type === "section")).toBe(true);
  });
});

const CARD = `$items = [{n: "one", t: "text one"}, {n: "two", t: "text two"}]
$done = ""
root = Root([@Each($items, "i", Container(i.n, [Actions([Details("Details", i.n, i.t), Button("Go", Action([@Set($done, i.n)]))])]))])`;

async function post(kit: any, client: any, access?: any) {
  const { ts } = await kit.postCard(client, target, CARD, { owner: "U1", placeholder: false, ...(access ? { access } : {}) });
  const posted = client.calls.find((c: any) => c.method === "chat.postMessage")!.args.blocks;
  const ids = posted.map((c: any) => c.child_blocks[0].elements[0].action_id as string);
  return { ts, ids };
}

describe("pressing Details through the kit", () => {
  it("opens item 2's body, with no submit, sends no event and leaves the card unchanged", async () => {
    const { kit, client, events, store } = setup();
    const { ts, ids } = await post(kit, client);
    const before = structuredClone(await store.get("C1", ts));
    expect(before?.locked).toBeUndefined();
    client.calls.length = 0;
    await kit.handleAction(client, act(ts, "U1", press(ids[1]!)));
    const views = opened(client);
    expect(views).toHaveLength(1);
    expect(views[0].submit).toBeUndefined();
    expect(views[0].callback_id).toBeUndefined();
    expect(views[0].title.text).toBe("two");
    expect(views[0].blocks).toEqual([{ type: "section", text: { type: "mrkdwn", text: "text two" } }]);
    expect(events).toEqual([]);
    expect(client.calls.map((c) => c.method)).toEqual(["views.open"]);
    expect(await store.get("C1", ts)).toEqual(before);
  });

  it("opens on a locked card, and the button survives the lock", async () => {
    const { kit, client, events, store } = setup();
    const { ts, ids } = await post(kit, client);
    const go = (await engineGo(kit, client, ts));
    await kit.handleAction(client, act(ts, "U1", press(go)));
    expect(client.calls.some((c) => c.method === "chat.update")).toBe(true);
    const lockedBlocks = client.calls.filter((c) => c.method === "chat.update").at(-1)!.args.blocks;
    expect(JSON.stringify(lockedBlocks)).toContain(ids[1]!);
    expect(JSON.stringify(lockedBlocks)).not.toContain(go);
    events.length = 0;
    client.calls.length = 0;
    const lockedBefore = structuredClone(await store.get("C1", ts));
    expect(lockedBefore?.locked).toBeDefined();
    await kit.handleAction(client, act(ts, "U2", press(ids[1]!)));
    expect(await store.get("C1", ts)).toEqual(lockedBefore);
    expect(opened(client)[0].blocks[0].text.text).toBe("text two");
    expect(client.calls.map((c) => c.method)).toEqual(["views.open"]);
    expect(events).toEqual([]);
  });

  it("opens for a non-owner, even when the access default is owner", async () => {
    const { kit, client, events } = setup();
    const { ts, ids } = await post(kit, client, { default: "owner" });
    client.calls.length = 0;
    await kit.handleAction(client, act(ts, "U9", press(ids[0]!)));
    expect(opened(client)[0].blocks[0].text.text).toBe("text one");
    expect(client.calls.map((c) => c.method)).toEqual(["views.open"]);
    expect(events).toEqual([]);
  });

  it("does not let a submit reach a Details spec", async () => {
    const { kit, client, store } = setup();
    const { ts, ids } = await post(kit, client);
    const card = (await store.get("C1", ts))!;
    const d = await decide({ user: "U1", actionId: ids[0]!, submit: { formId: ids[0]!.slice(5), values: {} } }, card);
    expect(d.type).toBe("ignore");
  });
});

/** The action id of the Go button of item 1, from the posted card. */
async function engineGo(_kit: any, client: any, _ts: string): Promise<string> {
  const posted = client.calls.find((c: any) => c.method === "chat.postMessage")!.args.blocks;
  return posted[0].child_blocks[0].elements[1].action_id as string;
}

describe("a normal Form is unchanged", () => {
  it("is refused for a non-owner under an owner default", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, `$t = ""\nroot = Root([Actions([Form("Edit", "Save", [TextInput("T", $t)]), Button("Go")])])`, { owner: "U1", placeholder: false, access: { default: "owner" } });
    const id = client.calls.find((c) => c.method === "chat.postMessage")!.args.blocks[0].elements[0].action_id as string;
    client.calls.length = 0;
    await kit.handleAction(client, act(ts, "U9", press(id)));
    expect(opened(client)).toHaveLength(0);
  });
});

describe("a normal Form on a locked card", () => {
  it("still returns locked", async () => {
    const { kit, client, store } = setup();
    const src = `$t = ""\n$d = ""\nroot = Root([Actions([Form("Edit", "Save", [TextInput("T", $t)]), Button("Go", Action([@Set($d, "x")]))])])`;
    const { ts } = await kit.postCard(client, target, src, { owner: "U1", placeholder: false });
    const row = client.calls.find((c) => c.method === "chat.postMessage")!.args.blocks[0].elements;
    await kit.handleAction(client, act(ts, "U1", press(row[1].action_id)));
    const card = (await store.get("C1", ts))!;
    expect(card.locked).toBeDefined();
    const d = await decide({ user: "U1", actionId: row[0].action_id }, card);
    expect(d.type).toBe("locked");
  });
});
