/**
 * Keeps a Button's statement name as its action id when the Button is reached
 * through an expression such as a ternary.
 *
 * OpenUI names a control after its statement (`merge = Button(...)` gives the
 * action id "merge") only when the statement is reached directly. Inside an
 * expression (`$phase == "ready" ? Actions([merge, hold]) : Actions([hold])`) the
 * name is lost and the id becomes `el_N`, which depends on which branch
 * rendered. So before rendering, each top-level `name = Button("label", ...)`
 * gets an invisible tag at the start of its label, and after rendering the tag
 * is read back, the action id is set to the name, and the tag is removed.
 *
 * The tag carries a random number chosen for each render, and the marker
 * characters are stripped from the template and the state first, so text a
 * user typed can never pass for a tag. A tag counts only at the very start of a
 * button's text, on a button OpenUI named `el_N`. If one tag shows on several
 * buttons (a Button inside @Each) none of them is renamed.
 *
 * Not tagged: Buttons whose first argument is not a plain string, Buttons
 * written inline instead of as their own statement, and statements named like
 * OpenUI's own ids (`el_3`).
 */

import { randomInt } from "node:crypto";

const START = "⁣";
const END = "⁤";
const ZERO = "​";
const ONE = "‌";
const NONCE_BITS = 16;
const INDEX_BITS = 12;
const LABEL_LIMIT = 75; // Slack's, and the one OpenUI applies to a button label

const bits = (n: number, width: number) => n.toString(2).padStart(width, "0").replace(/0/g, ZERO).replace(/1/g, ONE);
const unbits = (s: string) => parseInt(s.replace(new RegExp(ZERO, "g"), "0").replace(new RegExp(ONE, "g"), "1"), 2);
const MARKERS = new RegExp(`[${START}${END}]`, "g");

/** Removes the tag marker characters from every string in a value (state, form values). */
export function stripMarkers<T>(value: T): T {
  if (typeof value === "string") return value.replace(MARKERS, "") as T;
  if (Array.isArray(value)) return value.map(stripMarkers) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripMarkers(v)])) as T;
  return value;
}

const BUTTON_STATEMENT = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*Button\(\s*"/;
const GENERATED_ID = /^el_\d+$/;

/** Offsets where each top-level statement starts: a line outside any string, bracket or comment. */
function statementStarts(source: string): number[] {
  const starts: number[] = [];
  let depth = 0;
  let quote = "";
  let lineStart = true;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    // Comments run to the end of the line, as in OpenUI's own parser.
    if (c === "#" || (c === "/" && source[i + 1] === "/")) {
      while (i + 1 < source.length && source[i + 1] !== "\n") i++;
      continue;
    }
    if (lineStart && depth === 0 && !/\s/.test(c)) starts.push(i);
    lineStart = false;
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === "\n") lineStart = true;
  }
  return starts;
}

/** The text of a double-quoted literal starting at `open` (the quote), when it is the whole argument. */
function wholeLiteral(source: string, open: number): { text: string; end: number } | undefined {
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === '"') {
      const next = /^\s*[,)]/.test(source.slice(i + 1, i + 40));
      try {
        return next ? { text: JSON.parse(source.slice(open, i + 1)), end: i } : undefined;
      } catch {
        return undefined;
      }
    } else if (source[i] === "\n") return undefined;
  }
  return undefined;
}

export type Tagged = { source: string; nonce: number; buttons: { name: string; label: string }[] };

/** The source with a tag in every `name = Button("...", ...` statement. Marker characters in the source are removed first. */
export function tagButtons(original: string, nonce = randomInt(1 << NONCE_BITS)): Tagged {
  const source = original.replace(MARKERS, "");
  const buttons: Tagged["buttons"] = [];
  const inserts: { at: number; tag: string }[] = [];
  for (const start of statementStarts(source)) {
    const m = BUTTON_STATEMENT.exec(source.slice(start, start + 200));
    if (!m || buttons.length >= 1 << INDEX_BITS || GENERATED_ID.test(m[1]!)) continue;
    const open = start + m[0].length - 1;
    const lit = wholeLiteral(source, open);
    if (!lit) continue;
    inserts.push({ at: open + 1, tag: START + bits(nonce, NONCE_BITS) + bits(buttons.length, INDEX_BITS) + END });
    buttons.push({ name: m[1]!, label: lit.text });
  }
  let out = source;
  for (const { at, tag } of inserts.reverse()) out = out.slice(0, at) + tag + out.slice(at);
  return { source: out, nonce, buttons };
}

type Json = Record<string, any>;

/** Removes every tag from the render, and renames the action id of each tagged button to its statement name. */
export function untagRender<T extends { output: unknown; actionMap?: Record<string, any>; text?: string }>(result: T, tagged: Pick<Tagged, "nonce" | "buttons">): { result: T; ids: Record<string, string> } {
  const tagRe = new RegExp(`${START}${bits(tagged.nonce, NONCE_BITS)}([${ZERO}${ONE}]{${INDEX_BITS}})${END}`, "g");
  const strip = (s: string) => s.replace(tagRe, "");
  const found: { el: Json; inner: string; index: number }[] = [];
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node === "string") return strip(node);
    if (!node || typeof node !== "object") return node;
    const o = node as Json;
    const out: Json = {};
    for (const [k, v] of Object.entries(o)) out[k] = walk(v);
    const text = o.text?.text;
    if (o.type === "button" && typeof text === "string") {
      // A tag counts only at the very start of the text.
      const m = new RegExp(`^${tagRe.source}`).exec(text);
      const button = m && tagged.buttons[unbits(m[1]!)];
      if (button) {
        const clipped = strip(text);
        // The tag took room in the label; give it back (the label is the whole literal).
        const full = button.label.slice(0, LABEL_LIMIT);
        if (clipped.length < full.length && full.startsWith(clipped)) out.text = { ...o.text, text: full };
        if (typeof o.action_id === "string") found.push({ el: out, inner: o.action_id, index: unbits(m[1]!) });
      }
    }
    return out;
  };
  const output = walk(result.output);
  const actionMap = { ...(result.actionMap ?? {}) };
  const ids: Record<string, string> = {}; // public name -> id inside OpenUI
  const copies = new Map<number, number>();
  for (const f of found) copies.set(f.index, (copies.get(f.index) ?? 0) + 1);
  for (const { el, inner, index } of found) {
    const name = tagged.buttons[index]!.name;
    // One tag on several buttons (@Each): no copy is renamed. Only OpenUI's generated ids are renamed, and never onto an id in use.
    if (copies.get(index) !== 1 || !GENERATED_ID.test(inner) || name in actionMap) continue;
    ids[name] = inner;
    if (inner in actionMap) {
      actionMap[name] = actionMap[inner];
      delete actionMap[inner];
    }
    el.action_id = name;
  }
  return { result: { ...result, output, actionMap, ...(typeof result.text === "string" ? { text: strip(result.text) } : {}) } as T, ids };
}
