import { describe, expect, it } from "vitest";
import { withKitComponents } from "../src/components.js";
import { BLOCK_LIMITS, sanitize } from "../src/sanitize.js";
import { createCardEngine, extendLibrary } from "../src/openui/index.js";

const engine = createCardEngine(extendLibrary(withKitComponents()), { quiet: true });
const ctx = async (src: string) => ((await engine.renderState(`root = Root([${src}])`, {})).output[0] as any).elements;

describe("Context with an icon", () => {
  it("is text only as before", async () => {
    expect(await ctx(`Context("hi")`)).toEqual([{ type: "mrkdwn", text: "hi" }]);
  });

  it("puts an image element before the text for an https url", async () => {
    expect(await ctx(`Context("hi", "https://x.test/a.png", "Jira")`)).toEqual([
      { type: "image", image_url: "https://x.test/a.png", alt_text: "Jira" },
      { type: "mrkdwn", text: "hi" },
    ]);
    expect((await ctx(`Context("hi", "https://x.test/a.png")`))[0].alt_text).toBe("icon");
    expect((await ctx(`Context("hi", "https://x.test/a.png", "")`))[0].alt_text).toBe("icon");
  });

  it("ignores an empty or non-https url", async () => {
    for (const u of ["", "http://x.test/a.png", "javascript:alert(1)", "ftp://x/y", "https://"]) {
      expect(await ctx(`Context("hi", "${u}", "alt")`)).toEqual([{ type: "mrkdwn", text: "hi" }]);
    }
  });

  it("still takes OpenUI's list of Image", async () => {
    const el = await ctx(`Context("hi", [Image("https://x.test/a.png", "A")])`);
    expect(el[0]).toEqual({ type: "image", image_url: "https://x.test/a.png", alt_text: "A" });
  });

  it("works inside a Container and survives sanitize", async () => {
    const r = await engine.renderState(`root = Root([Container("T", [Context("hi", "https://x.test/a.png", "Jira")])])`, {});
    const el = (r.output[0] as any).child_blocks[0].elements;
    expect(el[0]).toMatchObject({ type: "image", alt_text: "Jira" });
    expect(sanitize([{ type: "context", elements: el }])[0]!.elements).toHaveLength(2);
    expect(BLOCK_LIMITS.message).toBe(50);
  });
});

describe("Context image limits and Details label", () => {
  it("cuts alt_text to 2000 and drops an image whose url is over 3000", async () => {
    const el = await ctx(`Context("hi", "https://x.test/a.png", "${"a".repeat(3000)}")`);
    expect(el[0].alt_text).toHaveLength(2000);
    expect(await ctx(`Context("hi", "https://x.test/${"u".repeat(3000)}", "alt")`)).toEqual([{ type: "mrkdwn", text: "hi" }]);
  });

  it("cuts a Details label without leaving half an emoji", async () => {
    const label = `x${"y".repeat(73)}😀😀`;
    const r = await engine.renderState(`root = Root([Actions([Details("${label}", "T", "b")])])`, {});
    const t = (r.output[0] as any).elements[0].text.text as string;
    expect(t.length).toBeLessThanOrEqual(75);
    expect(/[\ud800-\udbff]$/.test(t)).toBe(false);
  });
});

describe("Container title cap", () => {
  it("cuts a long title to 150 characters ending in an ellipsis, in a render and in raw blocks", async () => {
    const long = "T".repeat(300);
    const r = await engine.renderState(`root = Root([Container("${long}", [Section("x")])])`, {});
    const t = (r.output[0] as any).title.text as string;
    expect(t).toHaveLength(150);
    expect(t.endsWith("…")).toBe(true);
    const raw = sanitize([{ type: "container", title: { type: "plain_text", text: long }, child_blocks: [{ type: "section", text: { type: "mrkdwn", text: "x" } }] }]);
    expect(raw[0]!.title.text).toHaveLength(150);
    const exact = sanitize([{ type: "container", title: { type: "plain_text", text: "T".repeat(150) }, child_blocks: [{ type: "divider" }] }]);
    expect(exact[0]!.title.text).toBe("T".repeat(150));
  });
});
