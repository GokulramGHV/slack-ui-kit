import { describe, expect, it } from "vitest";
import { createSlackKit } from "../src/kit.js";
import { fakeClient } from "./helpers/fake-client.js";

const target = { channel: "C1" };
const now = () => new Date("2026-11-22T10:00:00.000Z");
const press = (ts: string, user: string, id: string) => ({
  type: "block_actions",
  user: { id: user },
  channel: { id: "C1" },
  message: { ts },
  trigger_id: "t",
  actions: [{ type: "button", action_id: id, text: { type: "plain_text", text: id } }],
});

// Control ids must be the statement names whichever branch of a ternary rendered them.
const CARD = `$phase = "ready"
$pressed = ""
$people = []
root = Root([row])
row = $phase == "ready" ? Actions([merge, hold]) : Actions([hold])
merge = Button("Merge", Action([@Set($pressed, "merge")]), "primary")
hold = Button("Hold", Action([@Set($pressed, "hold")]))`;

const actionIds = (blocks: any[]) => blocks.filter((b) => b.type === "actions").flatMap((b) => b.elements.map((e: any) => e.action_id));
const post = (kit: any, client: any, state: Record<string, unknown>) =>
  kit.postCard(client, target, CARD, {
    owner: "U1",
    placeholder: false,
    trusted: true,
    access: { byId: { merge: { users: ["UMERGE"] }, hold: { stateUsers: "people" } } },
    state,
  });

describe("stateUsers through the kit", () => {
  it("lets a listed user press and refuses the others", async () => {
    const kit = createSlackKit({ now, quiet: true });
    const client = fakeClient();
    const { ts } = await post(kit, client, { phase: "ready", people: ["U2ABC", "U3ABC"] });
    const denied: any = await kit.handleAction(client, press(ts, "U4ABC", "hold"));
    expect(denied.decision).toMatchObject({ type: "deny", message: "Only <@U2ABC> or <@U3ABC> can do this." });
    const owner: any = await kit.handleAction(client, press(ts, "U1", "hold"));
    expect(owner.decision.type).toBe("deny");
    const ok: any = await kit.handleAction(client, press(ts, "U3ABC", "hold"));
    expect(ok.decision.type).not.toBe("deny");
  });

  it("denies an empty list with 'Nobody can do this yet.'", async () => {
    const kit = createSlackKit({ now, quiet: true });
    const client = fakeClient();
    const { ts } = await post(kit, client, { phase: "ready", people: [] });
    const r: any = await kit.handleAction(client, press(ts, "U1", "hold"));
    expect(r.decision).toMatchObject({ type: "deny", message: "Nobody can do this yet." });
  });
});

describe("control ids through a ternary", () => {
  for (const [phase, expected] of [["ready", ["merge", "hold"]], ["held", ["hold"]]] as const) {
    it(`keeps statement names as action ids when the ${phase} branch renders`, async () => {
      const kit = createSlackKit({ now, quiet: true });
      const client = fakeClient();
      const { ts } = await post(kit, client, { phase, people: ["U2ABC"] });
      const card = await kit.getCard("C1", ts);
      expect(Object.keys(card!.controls).sort()).toEqual([...expected].sort());
    });
  }

  it("applies a byId rule for merge on press", async () => {
    const kit = createSlackKit({ now, quiet: true });
    const client = fakeClient();
    const { ts } = await post(kit, client, { phase: "ready", people: ["U2ABC"] });
    const denied: any = await kit.handleAction(client, press(ts, "U2ABC", "merge"));
    expect(denied.decision).toMatchObject({ type: "deny", message: "Only <@UMERGE> can do this." });
    const ok: any = await kit.handleAction(client, press(ts, "UMERGE", "merge"));
    expect(ok.decision.type).not.toBe("deny");
  });
});
