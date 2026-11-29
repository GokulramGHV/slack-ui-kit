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
 * Buttons whose first argument is not a plain string, and buttons written
 * inline instead of as their own statement, are not tagged.
 */

const START = "⁣";
const END = "⁤";
const ZERO = "​";
const ONE = "‌";
const BITS = 12;
const TAG_RE = new RegExp(`${START}([${ZERO}${ONE}]{${BITS}})${END}`, "g");

const encode = (n: number) => START + n.toString(2).padStart(BITS, "0").replace(/0/g, ZERO).replace(/1/g, ONE) + END;
const decode = (bits: string) => parseInt(bits.replace(new RegExp(ZERO, "g"), "0").replace(new RegExp(ONE, "g"), "1"), 2);

const BUTTON_STATEMENT = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*Button\(\s*"/;

/** Offsets where each top-level statement starts: a line outside any string or bracket. */
function statementStarts(source: string): number[] {
  const starts: number[] = [];
  let depth = 0;
  let inString = false;
  let lineStart = true;
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (lineStart && depth === 0 && !inString && !/\s/.test(c)) starts.push(i);
    lineStart = false;
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === "\n") lineStart = true;
  }
  return starts;
}

/** The source with a tag in every `name = Button("...` statement, and the names the tags stand for. */
export function tagButtons(source: string): { source: string; names: string[] } {
  const names: string[] = [];
  const inserts: { at: number; tag: string }[] = [];
  for (const start of statementStarts(source)) {
    const m = BUTTON_STATEMENT.exec(source.slice(start, start + 200));
    if (!m || names.length >= 1 << BITS) continue;
    inserts.push({ at: start + m[0].length, tag: encode(names.length) });
    names.push(m[1]!);
  }
  let out = source;
  for (const { at, tag } of inserts.reverse()) out = out.slice(0, at) + tag + out.slice(at);
  return { source: out, names };
}

type Json = Record<string, any>;

/** Removes every tag from the render, and renames the action id of each tagged button to its statement name. */
export function untagRender<T extends { output: unknown; actionMap?: Record<string, any>; text?: string }>(result: T, names: string[]): { result: T; ids: Record<string, string> } {
  const ids: Record<string, string> = {}; // public name -> id inside OpenUI
  const actionMap = { ...(result.actionMap ?? {}) };
  const strip = (s: string) => s.replace(TAG_RE, "");
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node === "string") return strip(node);
    if (!node || typeof node !== "object") return node;
    const o = node as Json;
    const out: Json = {};
    for (const [k, v] of Object.entries(o)) out[k] = walk(v);
    if (o.type === "button" && typeof o.action_id === "string" && typeof o.text?.text === "string") {
      const tag = new RegExp(TAG_RE.source).exec(o.text.text);
      const name = tag && names[decode(tag[1]!)];
      if (name) {
        const inner = o.action_id as string;
        // Never take over an id another control already has.
        if (inner !== name && !(name in actionMap)) {
          ids[name] = inner;
          if (inner in actionMap) {
            actionMap[name] = actionMap[inner];
            delete actionMap[inner];
          }
          out.action_id = name;
        }
      }
    }
    return out;
  };
  const output = walk(result.output);
  return { result: { ...result, output, actionMap, ...(typeof result.text === "string" ? { text: strip(result.text) } : {}) } as T, ids };
}
