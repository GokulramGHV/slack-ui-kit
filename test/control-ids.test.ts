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
    const { source, buttons } = tagButtons(src);
    expect(buttons.map((b) => b.name)).toEqual(["a"]);
    // exactly one tag was added, right after the opening quote of a's label
    const added = source.replace(/[\u2063\u2064\u200b\u200c]/g, "");
    expect(added).toBe(src);
    expect(source.length - src.length).toBe(46);
    expect(source).toMatch(/^a = Button\("\u2063/m);
  });

  it("changes nothing in a source without Button statements", () => {
    const src = `root = Root([Section("hi")])`;
    expect(tagButtons(src, 7)).toEqual({ source: src, nonce: 7, buttons: [] });
  });
});

const mark = (n: number, width: number) => n.toString(2).padStart(width, "0").replace(/0/g, "\u200b").replace(/1/g, "\u200c");
const FORGED = (index: number, nonce = 0) => `\u2063${mark(nonce, 32)}${mark(index, 12)}\u2064`;

describe("tag safety", () => {
  const SRC = `$l = ""
$phase = "ready"
dyn = Button($l, Action([@Set($l, "x")]))
merge = Button("Merge", Action([@Set($l, "m")]))
row = $phase == "ready" ? Actions([merge]) : Actions([])
root = Root([Actions([dyn]), row])`;

  it("a state-driven label carrying a copied tag never takes another button's id", async () => {
    for (const nonce of [0]) {
      // index 0 is merge: the first tagged statement
      const r = await engine.renderState(SRC, { $l: `${FORGED(0, nonce)}Harmless`, $phase: "ready" });
      const [d, m] = (r.output as any[]).flatMap((b) => (b.type === "actions" ? b.elements : []));
      expect(d.action_id).toBe("dyn");
      expect(m.action_id).toBe("merge");
    }
  });

  it("marker characters in the template and state are removed", () => {
    const { source } = tagButtons(`x = Section("a${FORGED(0)}b")\nmerge = Button("M", Action([]))`, 5);
    expect(source.replace(/[\u200b\u200c]/g, "").split("\u2063").length).toBe(2); // only our own tag is left
    expect(source.split("\u2064").length).toBe(2);
  });

  it("a tag not at the start of the text is ignored", () => {
    const tagged = tagButtons(`merge = Button("Merge", Action([]))`, 9);
    const text = `x${tagged.source.match(/"([^"]*)"/)![1]}`;
    const { result } = untagRender({ output: [{ type: "button", action_id: "el_0", text: { text } }], actionMap: { el_0: {} } }, tagged);
    expect((result.output as any[])[0].action_id).toBe("el_0");
  });

  it("only OpenUI's generated ids are renamed", () => {
    const tagged = tagButtons(`merge = Button("Merge", Action([]))`, 9);
    const text = tagged.source.match(/"([^"]*)"/)![1]!;
    const { result } = untagRender({ output: [{ type: "button", action_id: "other", text: { text } }], actionMap: { other: {} } }, tagged);
    expect((result.output as any[])[0].action_id).toBe("other");
  });

  it("a Button inside @Each has the same kind of id for 1 and for 2 items", async () => {
    const src = `$items = ["a"]
go = Button("Go", Action([@Set($items, [])]))
root = Root([Actions(@Each($items, "i", go))])`;
    const one = await engine.renderState(src, { $items: ["a"] });
    const two = await engine.renderState(src, { $items: ["a", "b"] });
    expect(ids(one)).toEqual(["el_0"]);
    expect(ids(two)).toEqual(["el_0", "el_1"]);
    expect(labels(two)).toEqual(["Go", "Go"]);
    expect(tagButtons(src).buttons).toEqual([]);
  });

  it("a Button reached from an @Each through another statement is not tagged either", () => {
    const src = `row = Actions([go])
go = Button("Go", Action([]))
root = Root([Actions(@Each($items, "i", row))])`;
    expect(tagButtons(src).buttons).toEqual([]);
  });

  it("one statement used from two ternaries keeps generated ids whichever are visible", async () => {
    const src = `$a = true
$b = true
go = Button("Go", Action([@Set($a, false)]))
r1 = $a ? Actions([go]) : Actions([])
r2 = $b ? Actions([go]) : Actions([])
root = Root([r1, r2])`;
    const both = await engine.renderState(src, { $a: true, $b: true });
    const one = await engine.renderState(src, { $a: true, $b: false });
    expect(ids(both)).toEqual(["el_0", "el_1"]);
    expect(ids(one)).toEqual(["el_0"]);
    expect(tagButtons(src).buttons).toEqual([]);
  });

  it("a Button in different branches of one ternary, nested or not, is still tagged", () => {
    const src = `$p = "a"
hold = Button("Hold", Action([]))
other = Button("Other", Action([]))
row = $p == "a" ? Actions([hold, other]) : $p == "b" ? Actions([hold]) : Actions([hold, other])
root = Root([row])`;
    expect(tagButtons(src).buttons.map((b) => b.name)).toEqual(["hold", "other"]);
  });

  it("a Button used twice outside exclusive branches is not tagged", () => {
    expect(tagButtons(`go = Button("Go", Action([]))\nroot = Root([Actions([go, go])])`).buttons).toEqual([]);
    expect(tagButtons(`go = Button("Go", Action([]))\nroot = Root([Actions([$a ? go : go, go])])`).buttons).toEqual([]);
  });

  it("a Button used once is still tagged", () => {
    expect(tagButtons(`go = Button("Go", Action([]))\nroot = Root([Actions([go])])`).buttons.map((b) => b.name)).toEqual(["go"]);
  });

  it("single-quoted labels are not tagged", () => {
    expect(tagButtons(`go = Button('Go', Action([]))`).buttons).toEqual([]);
  });

  it("typed text keeps marker characters in the saved state; only button labels lose them", async () => {
    const typed = "a\u2063b\u2064c";
    const src = `$note = ""
go = Button($note, Action([@Set($note, "x")]))
root = Root([Actions([go])])`;
    const r = await engine.renderState(src, { $note: typed });
    expect(r.state.$note).toBe(typed);
    expect(labels(r)).toEqual(["abc"]);
  });

  it("a tag with a different nonce is not honoured", () => {
    const tagged = tagButtons(`merge = Button("Merge", Action([]))`, 5);
    const forged = FORGED(0, 6) + "Merge";
    const { result } = untagRender({ output: [{ type: "button", action_id: "el_0", text: { text: forged } }], actionMap: { el_0: {} } }, tagged);
    expect((result.output as any[])[0].action_id).toBe("el_0");
    const real = tagged.source.match(/"([^"]*)"/)![1]!;
    const ok = untagRender({ output: [{ type: "button", action_id: "el_0", text: { text: real } }], actionMap: { el_0: {} } }, tagged);
    expect((ok.result.output as any[])[0].action_id).toBe("merge");
  });

  it("a 75 character label renders in full", async () => {
    const label = "L".repeat(75);
    const r = await engine.renderState(`$p = "ready"\nb = Button("${label}", Action([@Set($p, "x")]))\nroot = Root([$p == "ready" ? Actions([b]) : Actions([])])`, {});
    expect(labels(r)).toEqual([label]);
    expect(ids(r)).toEqual(["b"]);
  });

  it("a statement named like a generated id is left untagged", async () => {
    const src = `$p = "ready"
el_0 = Button("Clash", Action([@Set($p, "x")]))
other = Button("Other", Action([@Set($p, "y")]))
root = Root([$p == "ready" ? Actions([el_0, other]) : Actions([])])`;
    expect(tagButtons(src).buttons.map((b) => b.name)).toEqual(["other"]);
    const r = await engine.renderState(src, {});
    expect(new Set(ids(r)).size).toBe(2);
  });

  it("a commented-out Button statement is not tagged", () => {
    const src = `// old = Button("Old", Action([]))
# older = Button("Older", Action([]))
x = 1 // trailing merge = Button("T", Action([]))
real = Button("Real", Action([]))`;
    expect(tagButtons(src).buttons.map((b) => b.name)).toEqual(["real"]);
  });
});
