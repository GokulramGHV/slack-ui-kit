/**
 * Keeps a Button's or Form's statement name as its id when it is reached
 * through an expression such as a ternary.
 *
 * OpenUI names a control after its statement (`merge = Button(...)` gives the
 * action id "merge", `hold = Form(...)` gives "form:hold") only when the
 * statement is reached directly. Inside an
 * expression (`$phase == "ready" ? Actions([merge, hold]) : Actions([hold])`) the
 * name is lost and the id becomes `el_N`, which depends on which branch
 * rendered. So before rendering, each top-level `name = Button("label", ...)` or
 * `name = Form("title", ...)` gets an invisible tag at the start of its label or title, and after rendering the tag
 * is read back, the action id is set to the name (a Form's `forms` entry is
 * renamed too), and the tag is removed.
 *
 * The tag carries a random 32-bit number chosen for each render, and the marker
 * characters are stripped from the template first and from every button label
 * after rendering (the saved state is left as typed), so text a user typed can
 * never pass for a tag. A tag counts only at the very start of a
 * button's text, on a button OpenUI named `el_N`. If one tag shows on several
 * buttons (a Button inside @Each) none of them is renamed.
 *
 * Not tagged, so they keep OpenUI's `el_N`: Buttons whose first argument is not a
 * double-quoted string, Buttons written inline instead of as their own statement,
 * statements named like OpenUI's own ids (`el_3`), and statements that can render
 * more than once (used inside @Each, or from more than one place), because
 * the id must not depend on how many copies the data produces.
 */

import { randomInt } from "node:crypto";

const START = "⁣";
const END = "⁤";
const ZERO = "​";
const ONE = "‌";
const NONCE_BITS = 32;
const INDEX_BITS = 12;
const LABEL_LIMIT = 75; // Slack's, and the one OpenUI applies to a button label

const bits = (n: number, width: number) => n.toString(2).padStart(width, "0").replace(/0/g, ZERO).replace(/1/g, ONE);
const unbits = (s: string) => parseInt(s.replace(new RegExp(ZERO, "g"), "0").replace(new RegExp(ONE, "g"), "1"), 2);
const MARKERS = new RegExp(`[${START}${END}]`, "g");

const CONTROL_STATEMENT = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(Button|Form|Details)\(\s*"/;
const GENERATED_ID = /^(el|form)_\d+$/;
const GENERATED_BUTTON = /^el_\d+$/;
const GENERATED_FORM = /^form_\d+$/;

type Use = { statement: number; inEach: boolean; branches: Map<number, "then" | "else"> };
type Scan = { starts: number[]; refs: Map<string, Use[]> };

/**
 * Where each top-level statement starts (a line outside any string, bracket or
 * comment), and every place a name is used: which statement it is in and
 * whether it sits inside an `@Each(...)` call and which branch of which ternary
 * it is in (two uses in different branches of one ternary never show together).
 */
function scan(source: string): Scan {
  const starts: number[] = [];
  const refs: Scan["refs"] = new Map();
  type Frame = { each: boolean; open: { id: number; branch: "then" | "else" }[] };
  const stack: Frame[] = [{ each: false, open: [] }]; // stack[0] is the statement itself
  let ternaries = 0;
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
    const isStart = lineStart && stack.length === 1 && !/\s/.test(c);
    if (isStart) {
      starts.push(i);
      stack[0]!.open = [];
    }
    lineStart = false;
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[" || c === "{") {
      const each = c === "(" && /@Each\s*$/.test(source.slice(Math.max(0, i - 12), i));
      stack.push({ each, open: [] });
    } else if (c === ")" || c === "]" || c === "}") {
      if (stack.length > 1) stack.pop();
    } else if (c === "?") stack[stack.length - 1]!.open.push({ id: ternaries++, branch: "then" });
    else if (c === ":") {
      const then = [...stack[stack.length - 1]!.open].reverse().find((t) => t.branch === "then");
      if (then) then.branch = "else";
    } else if (c === ",") stack[stack.length - 1]!.open = [];
    else if (c === "\n") lineStart = true;
    else if (/[A-Za-z_]/.test(c) && !/[A-Za-z0-9_$@.]/.test(source[i - 1] ?? "")) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i, i + 80))![0];
      // The name a statement defines is not a use of it.
      if (!(isStart && /^\s*=(?!=)/.test(source.slice(i + word.length, i + word.length + 20)))) {
        const list = refs.get(word) ?? [];
        const branches = new Map<number, "then" | "else">();
        for (const f of stack) for (const t of f.open) branches.set(t.id, t.branch);
        list.push({ statement: starts.length - 1, inEach: stack.some((f) => f.each), branches });
        refs.set(word, list);
      }
      i += word.length - 1;
    }
  }
  return { starts, refs };
}

/** True when a statement can render more than once, or from several places: how many copies show depends on the data. */
function repeated(name: string, names: Map<number, string>, refs: Scan["refs"], seen = new Set<string>()): boolean {
  const uses = refs.get(name) ?? [];
  if (uses.some((u) => u.inEach)) return true;
  const exclusive = (a: Use, b: Use) => [...a.branches].some(([id, branch]) => b.branches.get(id) !== undefined && b.branches.get(id) !== branch);
  for (let i = 0; i < uses.length; i++) for (let j = i + 1; j < uses.length; j++) if (!exclusive(uses[i]!, uses[j]!)) return true;
  const use = uses[0];
  if (!use || seen.has(name)) return false;
  const parent = names.get(use.statement);
  return parent ? repeated(parent, names, refs, seen.add(name)) : false;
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

export type Tagged = { source: string; nonce: number; buttons: { name: string; label: string; kind?: "button" | "form" }[] };

/** The source with a tag in every `name = Button("...", ...` and `name = Form("...", ...` statement. Marker characters in the source are removed first. */
export function tagButtons(original: string, nonce = randomInt(2 ** NONCE_BITS)): Tagged {
  const source = original.replace(MARKERS, "");
  const buttons: Tagged["buttons"] = [];
  const inserts: { at: number; tag: string }[] = [];
  const { starts, refs } = scan(source);
  const names = new Map<number, string>();
  starts.forEach((start, i) => {
    const def = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(source.slice(start, start + 100));
    if (def) names.set(i, def[1]!);
  });
  for (const start of starts) {
    const m = CONTROL_STATEMENT.exec(source.slice(start, start + 200));
    if (!m || buttons.length >= 1 << INDEX_BITS || GENERATED_ID.test(m[1]!)) continue;
    // Whether a control is tagged must not depend on the data, so a statement that can show up
    // more than once (inside @Each, or used from several places) is never tagged.
    if (repeated(m[1]!, names, refs)) continue;
    const open = start + m[0].length - 1;
    const lit = wholeLiteral(source, open);
    if (!lit) continue;
    inserts.push({ at: open + 1, tag: START + bits(nonce, NONCE_BITS) + bits(buttons.length, INDEX_BITS) + END });
    buttons.push({ name: m[1]!, label: lit.text, kind: m[2] === "Button" ? "button" : "form" });
  }
  let out = source;
  for (const { at, tag } of inserts.reverse()) out = out.slice(0, at) + tag + out.slice(at);
  return { source: out, nonce, buttons };
}

type Json = Record<string, any>;

/** Removes every tag from the render, and renames the action id of each tagged button to its statement name. */
export function untagRender<T extends { output: unknown; actionMap?: Record<string, any>; forms?: Record<string, any>; text?: string }>(result: T, tagged: Pick<Tagged, "nonce" | "buttons">): { result: T; ids: Record<string, string>; formIds: Record<string, string> } {
  const tagRe = new RegExp(`${START}${bits(tagged.nonce, NONCE_BITS)}([${ZERO}${ONE}]{${INDEX_BITS}})${END}`, "g");
  const strip = (s: string) => s.replace(tagRe, "");
  const found: { el: Json; inner: string; index: number; form: boolean }[] = [];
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
      // Marker characters never belong in a button label (this is the only place they are removed).
      out.text = { ...o.text, text: strip(text).replace(MARKERS, "") };
      if (button) {
        const clipped = strip(text).replace(MARKERS, "");
        // The tag took room in the label; give it back (the label is the whole literal).
        const full = button.label.slice(0, LABEL_LIMIT);
        if (clipped.length < full.length && full.startsWith(clipped)) out.text = { ...o.text, text: full };
        const form = button.kind === "form";
        if (typeof o.action_id === "string" && (!form || o.action_id.startsWith("form:"))) found.push({ el: out, inner: form ? o.action_id.slice(5) : o.action_id, index: unbits(m[1]!), form });
      }
    }
    return out;
  };
  const output = walk(result.output);
  const actionMap = { ...(result.actionMap ?? {}) };
  const forms: Record<string, any> = {};
  // Forms keep their saved spec; the tag and marker characters leave the title (the modal's title).
  const cleanSpec = (spec: any) => (spec && typeof spec === "object" ? { ...(walk(spec) as Json), ...(typeof spec.title === "string" ? { title: strip(spec.title).replace(MARKERS, "") } : {}) } : spec);
  for (const [id, spec] of Object.entries(result.forms ?? {})) forms[id] = cleanSpec(spec);
  const ids: Record<string, string> = {}; // public name -> id inside OpenUI
  const formIds: Record<string, string> = {};
  const copies = new Map<number, number>();
  for (const f of found) copies.set(f.index, (copies.get(f.index) ?? 0) + 1);
  for (const { el, inner, index, form } of found) {
    const name = tagged.buttons[index]!.name;
    // One tag on several controls (@Each): no copy is renamed. Only OpenUI's generated ids are renamed, and never onto an id in use.
    if (copies.get(index) !== 1 || !(form ? GENERATED_FORM : GENERATED_BUTTON).test(inner) || name in (form ? forms : actionMap)) continue;
    if (form) {
      formIds[name] = inner;
      if (inner in forms) {
        forms[name] = forms[inner];
        delete forms[inner];
      }
      el.action_id = `form:${name}`;
      continue;
    }
    ids[name] = inner;
    if (inner in actionMap) {
      actionMap[name] = actionMap[inner];
      delete actionMap[inner];
    }
    el.action_id = name;
  }
  return { result: { ...result, output, actionMap, ...(result.forms ? { forms } : {}), ...(typeof result.text === "string" ? { text: strip(result.text) } : {}) } as T, ids, formIds };
}
