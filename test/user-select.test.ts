import { describe, expect, it } from "vitest";
import { createSlackKit, type CardEvent } from "../src/index.js";
import { buildPrompt } from "../src/openui/index.js";
import { fakeClient } from "./helpers/fake-client.js";

const target = { channel: "C1" };
const act = (ts: string, user: string, action: Record<string, unknown>) => ({
  type: "block_actions",
  user: { id: user },
  channel: { id: "C1" },
  message: { ts },
  trigger_id: "t",
  actions: [action],
});
function setup(o: Parameters<typeof createSlackKit>[0] = {}) {
  const events: CardEvent[] = [];
  const kit = createSlackKit({ quiet: true, onEvent: (e) => void events.push(e), ...o });
  return { kit, events, client: fakeClient() };
}

const ROW = `$who = ""
$done = ""
root = Root([a])
a = Actions([u, go])
u = UserSelect("Co-owner", $who)
go = Button("Go", Action([@Set($done, "yes")]))`;

const FORM = `$who = ""
$team = []
root = Root([Actions([f])])
f = Form("Start", "Start", [UserSelect("Co-owner", $who), MultiUserSelect("Team", $team)], null, ["team"])`;

describe("UserSelect in Actions", () => {
  it("renders Slack's users_select in its own full-width input block, above the buttons, saving on pick", async () => {
    const { kit } = setup();
    const r = await kit.render(ROW);
    expect(r.blocks[0]).toEqual({
      type: "input",
      dispatch_action: true,
      label: { type: "plain_text", text: "Co-owner" },
      element: { type: "users_select", action_id: "u", placeholder: { type: "plain_text", text: "Co-owner" } },
    });
    expect(r.blocks[1]).toMatchObject({ type: "actions", elements: [{ type: "button", action_id: "go" }] });
    expect(r.controls).toMatchObject({ u: "input", go: "button" });
  });

  it("a single Select in Actions also gets its own full-width input block", async () => {
    const { kit } = setup();
    const r: any = await kit.render(`$pick = "b"
root = Root([Actions([s, Button("Go", Action([@Set($pick, "a")]))])])
s = Select("Release PRs", $pick, [Option("a", "Rename"), Option("b", "Keep")])`);
    expect(r.blocks[0].type).toBe("input");
    expect(r.blocks[0].dispatch_action).toBe(true);
    expect(r.blocks[0].label.text).toBe("Release PRs");
    expect(r.blocks[0].element.type).toBe("static_select");
    expect(r.blocks[0].element.initial_option.value).toBe("b");
    expect(r.blocks[1].type).toBe("actions");
  });

  it("shows initial_user from state, and only a valid id", async () => {
    const { kit } = setup();
    const ok: any = await kit.render(ROW.replace('$who = ""', '$who = "U02ABC"'));
    expect(ok.blocks[0].element.initial_user).toBe("U02ABC");
    const bad: any = await kit.render(ROW.replace('$who = ""', '$who = "not an id"'));
    expect(bad.blocks[0].element.initial_user).toBeUndefined();
  });

  it("saves the picked id into state with no event by default; a cleared picker saves empty", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, ROW, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, act(ts, "U1", { type: "users_select", action_id: "u", selected_user: "U02ABC" }));
    expect(res.card.state.$who).toBe("U02ABC");
    expect(events).toEqual([]);
    const cleared: any = await kit.handleAction(client, act(ts, "U1", { type: "users_select", action_id: "u", selected_user: null }));
    expect(cleared.card.state.$who).toBe("");
  });

  it("a value that is not a Slack user id counts as empty", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, ROW, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, act(ts, "U1", { type: "users_select", action_id: "u", selected_user: "<@U1>; drop" }));
    expect(res.card.state.$who).toBe("");
  });

  it("someone who may not act cannot change it, and the card is redrawn", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, ROW, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, act(ts, "U2", { type: "users_select", action_id: "u", selected_user: "U09XYZ" }));
    expect(res.decision.type).toBe("deny");
    expect((await kit.getCard("C1", ts))!.state.$who).toBe("");
  });

  it("counts for required, and the lock summary shows the person", async () => {
    const { kit, events, client } = setup();
    const { ts } = await kit.postCard(client, target, ROW, { owner: "U1", placeholder: false, required: [["who"]] });
    const go = { type: "button", action_id: "go", text: { type: "plain_text", text: "Go" } };
    const refused: any = await kit.handleAction(client, act(ts, "U1", go));
    expect(refused.card.locked).toBeUndefined();
    expect(events).toEqual([]);
    await kit.handleAction(client, act(ts, "U1", { type: "users_select", action_id: "u", selected_user: "U02ABC" }));
    const ok: any = await kit.handleAction(client, act(ts, "U1", go));
    expect(ok.card.locked).toBeDefined();
    expect(events[0]!.state.$who).toBe("U02ABC");
    expect(ok.card.blocks.find((b: any) => b.type === "section").text.text).toBe("*Co-owner:* <@U02ABC>");
  });

  it("a picker sent in the same payload as the press counts", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, ROW, { owner: "U1", placeholder: false, required: [["who"]] });
    const payload = {
      ...act(ts, "U1", { type: "button", action_id: "go", text: { type: "plain_text", text: "Go" } }),
      state: { values: { b1: { u: { type: "users_select", selected_user: "U02ABC" } } } },
    };
    const ok: any = await kit.handleAction(client, payload);
    expect(ok.card.locked).toBeDefined();
    expect(ok.card.state.$who).toBe("U02ABC");
  });

  it("is taught to the model", () => {
    const p = buildPrompt(setup().kit.library);
    expect(p).toContain("UserSelect(name: string, value: $binding<string>)");
    expect(p).toContain("MultiUserSelect(name: string, values: $binding<string[]>)");
  });
});

describe("MultiUserSelect in Actions", () => {
  const MULTI = ROW.replace("[u, go]", "[go, u]").replace('$who = ""', "$who = []").replace('UserSelect("Co-owner", $who)', 'MultiUserSelect("Team", $who)');
  it("renders multi_users_select with initial_users and saves a list of valid ids", async () => {
    const { kit, client } = setup();
    const r: any = await kit.render(MULTI.replace("$who = []", '$who = ["U1AAA", "bad"]'));
    expect(r.blocks[1].element).toEqual({ type: "multi_users_select", action_id: "u", placeholder: { type: "plain_text", text: "Team" }, initial_users: ["U1AAA"] });
    const { ts } = await kit.postCard(client, target, MULTI, { owner: "U1", placeholder: false });
    const res: any = await kit.handleAction(client, act(ts, "U1", { type: "multi_users_select", action_id: "u", selected_users: ["U1AAA", "W2BBB", "oops"] }));
    expect(res.card.state.$who).toEqual(["U1AAA", "W2BBB"]);
  });
});

describe("UserSelect inside a Form", () => {
  const open = async (kit: any, client: any, ts: string, state?: object) => {
    await kit.handleAction(client, act(ts, "U1", { type: "button", action_id: "form:f" }));
    return client.calls.find((c: any) => c.method === "views.open")!.args.view;
  };

  it("the modal holds users_select and multi_users_select; the optional one is optional", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, FORM, { owner: "U1", placeholder: false });
    const view = await open(kit, client, ts);
    expect(view.blocks.map((b: any) => b.element.type)).toEqual(["users_select", "multi_users_select"]);
    expect(view.blocks[0].label.text).toBe("Co-owner");
    expect(view.blocks[0].optional).toBeUndefined();
    expect(view.blocks[1].optional).toBe(true);
    expect(view.blocks[0].element.action_id).toBe(view.blocks[0].block_id);
  });

  it("a submit saves the ids and fires the form event with them", async () => {
    const { kit, client, events } = setup();
    const { ts } = await kit.postCard(client, target, FORM, { owner: "U1", placeholder: false });
    const view = await open(kit, client, ts);
    const [a, b] = view.blocks;
    const r: any = await kit.handleViewSubmission(client, {
      type: "view_submission",
      user: { id: "U1" },
      view: {
        ...view,
        state: {
          values: {
            [a.block_id]: { [a.element.action_id]: { type: "users_select", selected_user: "U02ABC" } },
            [b.block_id]: { [b.element.action_id]: { type: "multi_users_select", selected_users: ["U03DEF", "x"] } },
          },
        },
      },
    });
    await r.done;
    expect(events[0]).toMatchObject({ type: "submit", control: { id: "form:f", kind: "form", value: { $who: "U02ABC", $team: ["U03DEF"] } } });
  });

  it("a submitted value that is not a user id counts as empty", async () => {
    const { kit, client, events } = setup();
    const { ts } = await kit.postCard(client, target, FORM, { owner: "U1", placeholder: false });
    const view = await open(kit, client, ts);
    const a = view.blocks[0];
    const r: any = await kit.handleViewSubmission(client, {
      type: "view_submission",
      user: { id: "U1" },
      view: { ...view, state: { values: { [a.block_id]: { [a.element.action_id]: { type: "users_select", selected_user: "nope" } } } } },
    });
    await r.done;
    expect((events[0]!.control as any).value.$who).toBe("");
  });

  it("the modal starts at the person already in state", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, target, FORM, { owner: "U1", placeholder: false, state: { who: "U02ABC", team: ["U03DEF"] } });
    const view = await open(kit, client, ts);
    expect(view.blocks[0].element.initial_user).toBe("U02ABC");
    expect(view.blocks[1].element.initial_users).toEqual(["U03DEF"]);
  });
});

describe("long picker names", () => {
  it("are cut to Slack's 150 characters in an Actions row, single and multi", async () => {
    const { kit } = setup();
    const long = "N".repeat(200);
    const r = await kit.render(`$a = ""
$b = []
root = Root([Actions([UserSelect("${long}", $a), MultiUserSelect("${long}", $b)])])`);
    const els: any[] = [];
    for (const b of r.blocks as any[]) {
      if (b.type === "actions") els.push(...b.elements);
      else if (b.element) els.push(b.element);
    }
    const pickers = els.filter((e) => e.type === "users_select" || e.type === "multi_users_select");
    expect(pickers).toHaveLength(2);
    for (const e of pickers) expect(e.placeholder.text).toHaveLength(150);
  });
});
