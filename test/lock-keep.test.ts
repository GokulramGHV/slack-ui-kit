import { describe, expect, it } from "vitest";
import { createSlackKit } from "../src/index.js";
import { splitText } from "../src/modal.js";
import { MemoryCardStore } from "../src/store.js";
import { fakeClient } from "./helpers/fake-client.js";

const target = { channel: "C1" };
const press = (ts: string, user: string, id: string) => ({
  type: "block_actions",
  user: { id: user },
  channel: { id: "C1" },
  message: { ts },
  trigger_id: "t",
  actions: [{ type: "button", action_id: id, text: { type: "plain_text", text: "x" } }],
});
const setup = () => ({ kit: createSlackKit({ quiet: true, store: new MemoryCardStore() }), client: fakeClient() });

/** Every element (any depth) of a list of blocks. */
const elements = (blocks: any[]): any[] => JSON.parse(JSON.stringify(blocks), (_k, v) => v) && flat(blocks);
function flat(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(flat);
  if (!node || typeof node !== "object") return [];
  return [node, ...Object.values(node).flatMap(flat)];
}
const summary = (blocks: any[]) => {
  const all = flat(blocks);
  return {
    ids: all.filter((e) => e.type === "button" && e.action_id && !e.url).map((e) => e.action_id as string),
    links: all.filter((e) => e.type === "button" && e.url).map((e) => e.url as string),
    feedback: all.some((e) => e.type === "feedback_buttons"),
  };
};

const FULL = `$done = ""
root = Root([Container("Draft", [Actions([Form("Edit", "Save", [TextInput("T", $done)]), Details("Details", "Draft", "full text"), LinkButton("Open in Jira", "https://jira.test/X-1"), Button("Other", Action([@Set($done, "other")])), Button("Create", Action([@Set($done, "create")]), "primary")])]), Feedback()])`;

/** After a lock: Details, the link button and feedback stay; the Form and both plain buttons are gone. */
function expectKept(blocks: any[]) {
  const s = summary(blocks);
  expect(s.ids.filter((i) => i.startsWith("form:"))).toHaveLength(1);
  expect(s.ids.filter((i) => !i.startsWith("form:"))).toEqual([]);
  expect(s.links).toEqual(["https://jira.test/X-1"]);
  expect(s.feedback).toBe(true);
  expect(JSON.stringify(blocks)).toContain("Details");
  expect(JSON.stringify(blocks)).not.toContain('"Edit"');
}

async function postFull(kit: any, client: any) {
  const { ts } = await kit.postCard(client, target, FULL, { owner: "U1", placeholder: false });
  const posted = client.calls.find((c: any) => c.method === "chat.postMessage").args.blocks;
  const s = summary(posted);
  const [formA, formB] = s.ids.filter((i) => i.startsWith("form:"));
  const detailsId = (flat(posted).find((e) => e.type === "button" && e.text?.text === "Details") as any).action_id as string;
  const createId = (flat(posted).find((e) => e.type === "button" && e.text?.text === "Create") as any).action_id as string;
  void formA, formB;
  return { ts, detailsId, createId };
}

describe("Details, link buttons and feedback survive every lock path", () => {
  it("applyDecision: a press of Create", async () => {
    const { kit, client } = setup();
    const { ts, createId } = await postFull(kit, client);
    await kit.handleAction(client, press(ts, "U1", createId));
    expectKept(client.calls.filter((c) => c.method === "chat.update").at(-1)!.args.blocks);
  });

  it("closeCard", async () => {
    const { kit, client } = setup();
    const { ts } = await postFull(kit, client);
    expect(await kit.closeCard(client, "C1", ts, { note: "Closed." })).toBe(true);
    expectKept(client.calls.filter((c) => c.method === "chat.update").at(-1)!.args.blocks);
  });

  it("the failed-after-lock path", async () => {
    const { kit, client } = setup();
    const { ts, createId } = await postFull(kit, client);
    kit.engine.applyInteraction = async () => {
      throw new Error("engine crashed");
    };
    await kit.handleAction(client, press(ts, "U1", createId));
    const card = (await kit.getCard("C1", ts))!;
    expect(card.locked?.afterNote).toBeDefined();
    expectKept(card.blocks);
    expectKept(client.calls.filter((c) => c.method === "chat.update").at(-1)!.args.blocks);
  });

  it("the relock in updateCard, after a Create press (a draft that becomes a created ticket)", async () => {
    const { kit, client } = setup();
    const SRC = `$done = ""
$key = ""
root = Root([Container("Draft", [Actions([Button("Create", Action([@Set($done, "create")]), "primary")])])])`;
    const { ts } = await kit.postCard(client, target, SRC, { owner: "U1", placeholder: false });
    const create = summary(client.calls.find((c) => c.method === "chat.postMessage")!.args.blocks).ids[0]!;
    await kit.handleAction(client, press(ts, "U1", create));
    expect((await kit.getCard("C1", ts))!.locked).toBeDefined();
    expect(await kit.updateCard(client, "C1", ts, { data: { key: "X-1" }, replaceKeys: [], source: FULL })).toBe(true);
    const blocks = client.calls.filter((c) => c.method === "chat.update").at(-1)!.args.blocks;
    expectKept(blocks);
    expect(JSON.stringify(blocks)).toContain("pressed by <@U1>");
  });

  it("updateCard on a closed card", async () => {
    const { kit, client } = setup();
    const { ts } = await postFull(kit, client);
    await kit.closeCard(client, "C1", ts, { note: "Closed." });
    expect(await kit.updateCard(client, "C1", ts, { data: {}, replaceKeys: [] })).toBe(true);
    expectKept(client.calls.filter((c) => c.method === "chat.update").at(-1)!.args.blocks);
  });
});

describe("splitText keeps markup whole", () => {
  it("never goes over 3000 when a hard cut leaves a code block open", () => {
    const parts = splitText("ab <https://x|a b>```" + "y".repeat(4000));
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(3000);
    // The input never closes its block, so only the sections before the last must be balanced.
    for (const p of parts.slice(0, -1)) expect((p.match(/```/g) ?? []).length % 2).toBe(0);
  }, 2000);

  it("closes and reopens a code block at a cut", () => {
    const code = Array.from({ length: 400 }, (_, i) => `line ${i} of the log output`).join("\n");
    const parts = splitText(`intro\n\`\`\`\n${code}\n\`\`\`\nafter`);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(3000);
      expect((p.match(/```/g) ?? []).length % 2).toBe(0);
    }
    expect(parts[1]!.startsWith("```")).toBe(true);
    expect(parts.join("\n")).toContain("line 399 of the log output");
  });

  it("does not cut inside a <url|label> link", () => {
    const link = "<https://x.test/a|a link with several words>";
    const text = `${"a".repeat(2985)} ${link} tail`;
    const parts = splitText(text);
    expect(parts).toEqual(["a".repeat(2985), `${link} tail`]);
  });

  it("uses a blank line only in the second half of the window, else a newline", () => {
    const parts = splitText(`hd\n\n${"b".repeat(1000)}\n${"c".repeat(2500)}`);
    expect(parts[0]).toBe(`hd\n\n${"b".repeat(1000)}`);
    const many = splitText(Array.from({ length: 60 }, () => "hd").join("\n\n") + "\n\n" + "x".repeat(3000));
    expect(many.length).toBeLessThanOrEqual(3);
  });

  const check = (text: string) => {
    const parts = splitText(text);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(3000);
      expect((p.match(/```/g) ?? []).length % 2).toBe(0);
    }
    const core = (t: string) => t.replace(/`/g, "").replace(/\s/g, "");
    expect(parts.map(core).join("")).toBe(core(text));
    return parts;
  };

  it("finishes on one long code line, and keeps every section balanced and within 3000", { timeout: 2000 }, () => {
    const parts = check("```\n" + "z".repeat(5000) + "\n```");
    expect(parts.length).toBeGreaterThan(1);
  });

  it("finishes on a long code block of words after an intro line", { timeout: 2000 }, () => {
    check("see log:\n```\n" + "word ".repeat(1200) + "\n```");
  });

  it("finishes on a lone code line past the limit, with emoji and no spaces", { timeout: 2000 }, () => {
    check("```\n" + "😀".repeat(4000) + "\n```");
  });
});
