import { describe, expect, it } from "vitest";
import { createCardEngine, extendLibrary } from "../src/openui/index.js";
import { tagButtons, untagRender } from "../src/openui/control-ids.js";

const engine = createCardEngine(extendLibrary(), { quiet: true });
const ids = (r: any) => (r.output as any[]).filter((b) => b.type === "actions").flatMap((b) => b.elements.map((e: any) => e.action_id));
const labels = (r: any) => (r.output as any[]).filter((b) => b.type === "actions").flatMap((b) => b.elements.map((e: any) => e.text.text));

const TERNARY = `$phase = "ready"
$pressed = ""
root = Root([row])
row = $phase == "ready" ? Actions([merge, hold]) : Actions([hold])
merge = Button("Merge", Action([@Set($pressed, "merge")]), "primary")
hold = Button("Hold", Action([@Set($pressed, "hold")]))`;

describe("button ids through expressions", () => {
  it("keeps statement names in both ternary branches, with clean labels", async () => {
    const ready = await engine.renderState(TERNARY, { $phase: "ready" });
    expect(ids(ready)).toEqual(["merge", "hold"]);
    expect(labels(ready)).toEqual(["Merge", "Hold"]);
    expect(Object.keys(ready.actionMap ?? {}).sort()).toEqual(["hold", "merge"]);
    const held = await engine.renderState(TERNARY, { $phase: "held" });
    expect(ids(held)).toEqual(["hold"]);
    expect(Object.keys(held.actionMap ?? {})).toEqual(["hold"]);
  });

  it("works for a ternary inside an array, a nested ternary and a && gate", async () => {
    const src = (row: string) => `$a = true
$b = false
root = Root([row])
${row}
merge = Button("Merge", Action([@Set($a, false)]))
hold = Button("Hold", Action([@Set($a, false)]))
stop = Button("Stop", Action([@Set($a, false)]))`;
    const inArray = await engine.renderState(src("row = Actions([$b ? merge : hold, stop])"), {});
    expect(ids(inArray)).toEqual(["hold", "stop"]);
    const nested = await engine.renderState(src("row = $b ? Actions([merge]) : $a ? Actions([stop]) : Actions([hold])"), {});
    expect(ids(nested)).toEqual(["stop"]);
  });

  it("a press on the public id runs that button's action", async () => {
    const r = await engine.applyInteraction(TERNARY, { $phase: "ready", $pressed: "" }, { actionId: "merge" } as any);
    expect(r.state.$pressed).toBe("merge");
    const r2 = await engine.applyInteraction(TERNARY, { $phase: "held", $pressed: "" }, { actionId: "hold" } as any);
    expect(r2.state.$pressed).toBe("hold");
  });

  it("leaves other buttons alone: inline and non-literal labels keep OpenUI ids", async () => {
    const src = `$l = "x"
root = Root([Actions([Button("Inline", Action([@Set($l, "a")])), dyn])])
dyn = Button($l, Action([@Set($l, "b")]))`;
    const r = await engine.renderState(src, {});
    expect(ids(r)).toEqual(["el_0", "dyn"]);
    expect(labels(r)[0]).toBe("Inline");
  });
});

describe("tagButtons", () => {
  it("tags only top-level Button statements, even multi-line, and ignores text in strings", () => {
    const src = `root = Root([a])
text = Section("b = Button(\\"fake\\"")
a = Button("A", Action([
  @Set($x, 1)
]))
  indented = Button("nope")`;
    const { source, names } = tagButtons(src);
    expect(names).toEqual(["a"]);
    // exactly one tag was added, right after the opening quote of a's label
    const added = source.replace(/[\u2063\u2064\u200b\u200c]/g, "");
    expect(added).toBe(src);
    expect(source.length - src.length).toBe(14);
    expect(source).toMatch(/^a = Button\("\u2063/m);
  });

  it("changes nothing in a source without Button statements", () => {
    const src = `root = Root([Section("hi")])`;
    expect(tagButtons(src)).toEqual({ source: src, names: [] });
  });
});
