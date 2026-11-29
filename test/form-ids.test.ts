import { describe, expect, it } from "vitest";
import { withKitComponents } from "../src/components.js";
import { createSlackKit } from "../src/kit.js";
import { createCardEngine, extendLibrary } from "../src/openui/index.js";
import { tagButtons, untagRender } from "../src/openui/control-ids.js";
import type { CardEvent } from "../src/types.js";
import { fakeClient } from "./helpers/fake-client.js";

const engine = createCardEngine(extendLibrary(withKitComponents()), { quiet: true });
const ids = (r: any) => (r.output as any[]).filter((b) => b.type === "actions").flatMap((b) => b.elements.map((e: any) => e.action_id));
const labels = (r: any) => (r.output as any[]).filter((b) => b.type === "actions").flatMap((b) => b.elements.map((e: any) => e.text.text));

const FORMS = `$phase = "a"
$reason = ""
$why = ""
root = Root([row])
hold = Form("Hold", "Put on hold", [TextInput("Reason", $reason)])
release = Form("Release", "Release", [TextInput("Why", $why)])
go = Button("Go", Action([@Set($phase, "x")]))`;

describe("form ids through expressions", () => {
  it("keeps the statement name in both ternary branches, with clean titles", async () => {
    const src = `${FORMS}\nrow = $phase == "a" ? Actions([go, hold, release]) : Actions([release])`;
    const a = await engine.renderState(src, { $phase: "a" });
    expect(ids(a)).toEqual(["go", "form:hold", "form:release"]);
    expect(labels(a)).toEqual(["Go", "Hold", "Release"]);
    expect(Object.keys(a.forms).sort()).toEqual(["hold", "release"]);
    expect(a.forms.hold!.title).toBe("Hold");
    const b = await engine.renderState(src, { $phase: "b" });
    expect(ids(b)).toEqual(["form:release"]);
    expect(Object.keys(b.forms)).toEqual(["release"]);
  });

  it("holds for a ternary inside an array, and for nested ternaries", async () => {
    const inArray = await engine.renderState(`${FORMS}\nrow = Actions([$phase == "a" ? hold : release, go])`, {});
    expect(ids(inArray)).toEqual(["form:hold", "go"]);
    const nested = `${FORMS}\nrow = $phase == "a" ? Actions([hold]) : $phase == "b" ? Actions([release, hold]) : Actions([release])`;
    expect(ids(await engine.renderState(nested, { $phase: "a" }))).toEqual(["form:hold"]);
    expect(ids(await engine.renderState(nested, { $phase: "b" }))).toEqual(["form:release", "form:hold"]);
    expect(ids(await engine.renderState(nested, { $phase: "c" }))).toEqual(["form:release"]);
  });

  it("a Form used directly keeps its id and a clean title", async () => {
    const r = await engine.renderState(`${FORMS}\nrow = Actions([hold, release])`, {});
    expect(ids(r)).toEqual(["form:hold", "form:release"]);
    expect(labels(r)).toEqual(["Hold", "Release"]);
    expect(r.forms.release!.title).toBe("Release");
  });

  it("a Form inside @Each is not tagged: generated ids for 1 and for 2 items", async () => {
    const src = `$items = ["a"]
$note = ""
f = Form("Edit", "Save", [TextInput("Note", $note)])
root = Root([Actions(@Each($items, "i", f))])`;
    expect(tagButtons(src).buttons).toEqual([]);
    const one = await engine.renderState(src, { $items: ["a"] });
    const two = await engine.renderState(src, { $items: ["a", "b"] });
    expect(ids(one)).toEqual(["form:form_0"]);
    expect(ids(two)).toEqual(["form:form_0", "form:form_1"]);
    expect(labels(two)).toEqual(["Edit", "Edit"]);
    expect(two.forms.form_1!.title).toBe("Edit");
  });

  it("a Form reached from an @Each through another statement is not tagged either", () => {
    const src = `row = Actions([f])
f = Form("Edit", "Save", [TextInput("N", $n)])
root = Root([Actions(@Each($items, "i", row))])`;
    expect(tagged(src)).toEqual([]);
  });

  it("one Form used from two separate ternaries keeps generated ids", async () => {
    const src = `$a = true
$b = true
$n = ""
f = Form("Edit", "Save", [TextInput("N", $n)])
r1 = $a ? Actions([f]) : Actions([])
r2 = $b ? Actions([f]) : Actions([])
root = Root([r1, r2])`;
    expect(tagged(src)).toEqual([]);
    expect(ids(await engine.renderState(src, { $a: true, $b: true }))).toEqual(["form:form_0", "form:form_1"]);
    expect(ids(await engine.renderState(src, { $a: true, $b: false }))).toEqual(["form:form_0"]);
  });

  it("a Form used twice, or with a non-literal title, is not tagged; a Form used once is", () => {
    expect(tagged(`f = Form("E", "S", [])\nroot = Root([Actions([f, f])])`)).toEqual([]);
    expect(tagged(`f = Form('E', "S", [])`)).toEqual([]);
    expect(tagged(`f = Form($t, "S", [])`)).toEqual([]);
    expect(tagged(`f = Form("E", "S", [])\nroot = Root([Actions([f])])`)).toEqual(["f"]);
    expect(tagged(`el_0 = Button("A", Action([]))\nform_0 = Form("B", "S", [])\nok = Form("C", "S", [])`)).toEqual(["ok"]);
  });

  it("a Button and a Form share one tag scheme: one nonce, distinct indexes", () => {
    const t = tagButtons(`go = Button("Go", Action([]))\nf = Form("F", "S", [])`, 3);
    expect(t.buttons).toEqual([
      { name: "go", label: "Go", kind: "button" },
      { name: "f", label: "F", kind: "form" },
    ]);
    expect(t.source.length - `go = Button("Go", Action([]))\nf = Form("F", "S", [])`.length).toBe(92);
  });

  it("a 75 character title renders in full", async () => {
    const title = "T".repeat(75);
    const r = await engine.renderState(`$p = "a"\nf = Form("${title}", "S", [TextInput("N", $n)])\n$n = ""\nroot = Root([$p == "a" ? Actions([f]) : Actions([])])`, {});
    expect(labels(r)).toEqual([title]);
    expect(ids(r)).toEqual(["form:f"]);
    expect(r.forms.f!.title).toBe(title);
  });
});

const tagged = (src: string) => tagButtons(src).buttons.map((b) => b.name);
const mark = (n: number, width: number) => n.toString(2).padStart(width, "0").replace(/0/g, "​").replace(/1/g, "‌");
const FORGED = (index: number, nonce = 0) => `⁣${mark(nonce, 32)}${mark(index, 12)}⁤`;

describe("form tag safety", () => {
  it("a forged tag in a title, in the template or in state, never gives a form another's id", async () => {
    const src = `$phase = "a"
$t = ""
$n = ""
dyn = Form($t, "S", [TextInput("N", $n)])
hold = Form("Hold", "S", [TextInput("N", $n)])
root = Root([$phase == "a" ? Actions([hold, dyn]) : Actions([dyn])])`;
    const r = await engine.renderState(src, { $t: `${FORGED(0)}Harmless`, $phase: "a" });
    expect(ids(r)).toEqual(["form:hold", "form:form_1"]); // dyn has a non-literal title: untagged, generated id
    expect(labels(r).map((l: string) => l.replace(/[\u200b\u200c]/g, ""))).toEqual(["Hold", "Harmless"]); // the copied marker characters are gone, only invisible bits are left
    const inTemplate = tagButtons(`f = Form("a${FORGED(0)}b", "S", [])`, 5);
    expect(inTemplate.source.replace(/[​‌]/g, "").split("⁣").length).toBe(2);
  });

  it("a tag with a different nonce, or not at the start, is not honoured; only generated form ids are renamed", () => {
    const t = tagButtons(`f = Form("Edit", "S", [])`, 5);
    const real = t.source.match(/"([^"]*)"/)![1]!;
    const run = (text: string, id: string) => (untagRender({ output: [{ type: "button", action_id: id, text: { text } }], actionMap: {}, forms: { [id.slice(5)]: { title: "Edit" } } } as any, t).result as any).output[0].action_id;
    expect(run(FORGED(0, 6) + "Edit", "form:form_0")).toBe("form:form_0");
    expect(run("x" + real, "form:form_0")).toBe("form:form_0");
    expect(run(real, "form:other")).toBe("form:other");
    expect(run(real, "form:form_0")).toBe("form:f");
  });
});

describe("opening and submitting a form found by id after a re-render", () => {
  const SRC = `$phase = "a"
$reason = ""
root = Root([$phase == "a" ? Actions([filler, hold]) : Actions([hold])])
filler = Form("Other", "Go", [TextInput("X", $x)])
$x = ""
hold = Form("Hold", "Put on hold", [TextInput("Reason", $reason)])`;
  const setup = () => {
    const events: CardEvent[] = [];
    const kit = createSlackKit({ quiet: true, interval: 0, onEvent: (e) => void events.push(e) });
    return { kit, events, client: fakeClient() };
  };
  const press = (ts: string, id: string) => ({ type: "block_actions", user: { id: "U1" }, channel: { id: "C1" }, message: { ts }, trigger_id: "t", actions: [{ type: "button", action_id: id }] });

  it("the modal opens and the submit lands on form:hold in either branch", async () => {
    for (const phase of ["a", "b"]) {
      const { kit, client, events } = setup();
      const { ts } = await kit.postCard(client, { channel: "C1" }, SRC, { owner: "U1", placeholder: false, state: { phase } });
      const card = (await kit.getCard("C1", ts))!;
      expect(Object.keys(card.controls)).toContain("form:hold");
      expect(Object.keys(card.forms!)).toContain("hold");
      client.calls.length = 0;
      await kit.handleAction(client, press(ts, "form:hold"));
      const view = client.calls.find((c) => c.method === "views.open")!.args.view;
      expect(view.title.text).toBe("Hold");
      const input = view.blocks[0];
      const r: any = await kit.handleViewSubmission(client, {
        type: "view_submission",
        user: { id: "U1" },
        view: { ...view, state: { values: { [input.block_id]: { [input.element.action_id]: { type: "plain_text_input", value: "wait" } } } } },
      });
      await r.done;
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ type: "submit", control: { id: "form:hold", kind: "form", value: { $reason: "wait" } } });
      expect(JSON.stringify(client.calls)).not.toMatch(/[⁣⁤​‌]/);
    }
  });

  it("the same form is found again after the card is redrawn in the other branch", async () => {
    const { kit, client } = setup();
    const { ts } = await kit.postCard(client, { channel: "C1" }, SRC, { owner: "U1", placeholder: false, state: { phase: "a" } });
    await kit.updateCard(client, "C1", ts, { data: { phase: "b" }, replaceKeys: [] });
    client.calls.length = 0;
    await kit.handleAction(client, press(ts, "form:hold"));
    expect(client.calls.some((c) => c.method === "views.open")).toBe(true);
  });
});
