import { buildModal } from "@openuidev/channels/slack";
import { blocks, clipTo, type AlertLevel } from "./blocks.js";
import type { FormNotice } from "./components.js";
import { USER_ID } from "./ids.js";
import { BLOCK_LIMITS, decodePlainText, sanitize, type Block } from "./sanitize.js";
import { isReadOnlySpec, type FormSpec } from "./types.js";

type Field = { target: string; kind: string; options?: unknown[] };

/** A Select or MultiSelect with no options: OpenUI would swap in a text box, so it is left out. */
const noOptions = (f: Field) => (f.kind === "select" || f.kind === "multiselect") && !(f.options ?? []).length;

/** Slack takes at most 3000 characters in a section's text. */
const SECTION_MAX = 3000;
const CUT_NOTE = "Text cut, see the ticket for the rest.";

/** Number of ``` fences in a text. */
const fences = (t: string) => (t.match(/```/g) ?? []).length;

/** A cut must leave a piece longer than a reopened fence ("```\n"). */
const MIN_CUT = 5;

/** Where to cut `rest` (longer than `limit`): a blank line in the second half of the window, else a newline, else a space, else mid-word. Never inside a `<...>` token or a surrogate pair. */
function cutPoint(rest: string, limit: number): number {
  const window = rest.slice(0, limit + 1); // the char after the window may itself be the separator
  // A separator within the first MIN_CUT characters would leave a piece of little or nothing (such as a lone reopened
  // fence), so it does not count: every cut consumes real text, and the loop in splitText always makes progress.
  const last = (sep: string) => {
    const i = window.lastIndexOf(sep);
    return i >= MIN_CUT ? i : -1;
  };
  let at = last("\n\n");
  if (at < limit / 2) at = last("\n");
  if (at < 0) at = last(" ");
  if (at < 0) {
    at = limit;
    const c = rest.charCodeAt(at - 1);
    if (c >= 0xd800 && c <= 0xdbff) at--;
  }
  // Do not cut inside a <mention|link|date> token that closes later.
  const head = rest.slice(0, at);
  const open = head.lastIndexOf("<");
  if (open > 0 && open > head.lastIndexOf(">") && /^<[^\s<>]/.test(rest.slice(open)) && rest.indexOf(">", at) !== -1 && rest.indexOf(">", at) - open <= limit / 2) at = open;
  return at;
}

/**
 * Split text into pieces of at most `max` characters. Each cut falls at a blank line (when in the second half of
 * the piece), else a newline, else a space; only text with none of those is cut mid-word (never inside a surrogate
 * pair or a `<...>` link). A ``` code block left open at a cut is closed there and reopened at the start of the next
 * piece. Whitespace at a cut is dropped and empty pieces are skipped.
 */
export function splitText(text: string, max = SECTION_MAX): string[] {
  const out: string[] = [];
  let rest = text.replace(/\r\n?/g, "\n").trim();
  // A hard cut at `limit`, never between the halves of a surrogate pair.
  const hard = (limit: number) => (/[\ud800-\udbff]/.test(rest[limit - 1] ?? "") ? limit - 1 : limit);
  while (rest.length > max) {
    let limit = max;
    let at = cutPoint(rest, limit);
    let odd = fences(rest.slice(0, at)) % 2 === 1;
    // Closing the block needs room for "\n```": cut again, shorter.
    if (odd) {
      limit = max - 4;
      at = cutPoint(rest, limit);
      odd = fences(rest.slice(0, at)) % 2 === 1;
    }
    // Defensive: a cut must consume real text past a reopened fence, or the loop could stall.
    // Cut at max - 4, so a fence closed after the piece still fits in max.
    if (at < MIN_CUT) {
      at = hard(max - 4);
      odd = fences(rest.slice(0, at)) % 2 === 1;
    }
    const piece = rest.slice(0, at).trim();
    const remainder = rest.slice(at).trim();
    if (odd) {
      out.push(`${piece}\n\`\`\``);
      rest = `\`\`\`\n${remainder}`;
    } else {
      if (piece) out.push(piece);
      rest = remainder;
    }
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * The modal Details opens: a title, a Close button, and the body as mrkdwn sections. No submit, no inputs, and
 * no callback id or hidden data, so nothing is ever sent to the bot. Over 100 blocks the text is cut with a note.
 */
export function detailsModal(spec: FormSpec): Record<string, any> {
  const { title, body } = spec as any as { title?: string; body?: string };
  const pieces = splitText(String(body ?? ""));
  const limit = BLOCK_LIMITS.modal;
  const sections: Block[] = (pieces.length ? pieces : ["No details."]).map((t) => ({ type: "section", text: { type: "mrkdwn", text: t } }));
  const shown = sections.length > limit ? [...sections.slice(0, limit - 1), { type: "context", elements: [{ type: "mrkdwn", text: CUT_NOTE }] }] : sections;
  return decodePlainText({
    type: "modal",
    title: { type: "plain_text", text: clipTo(String(title ?? "").trim() || "Details", 24) },
    close: { type: "plain_text", text: "Close" },
    blocks: sanitize(shown, "modal"),
  });
}

/**
 * The modal a form opens: OpenUI's modal, with any Alert notices put back in
 * their places among the fields, fields named in `optional` marked optional,
 * dropdowns with no options left out, cleaned and capped for a modal.
 */
export function formModal(spec: FormSpec, privateMetadata: string, callbackId: string): Record<string, any> {
  if (isReadOnlySpec(spec)) return detailsModal(spec);
  const all: Field[] = ((spec as any).fields ?? []) as Field[];
  const kept = all.filter((f) => !noOptions(f));
  // A notice sits before a field index; count only the fields that stay before it.
  const notices: FormNotice[] = ((spec as any).notices ?? []).map((n: FormNotice) => ({
    ...n,
    before: all.slice(0, n.before).filter((f) => !noOptions(f)).length,
  }));
  const view: Record<string, any> = decodePlainText(buildModal({ ...(spec as any), fields: kept }, privateMetadata));
  view.callback_id = callbackId;
  // People pickers went through OpenUI as text fields: put Slack's pickers in their place.
  const userFields: Record<string, boolean> = (spec as any).userFields ?? {};
  if (Object.keys(userFields).length) {
    const initials = new Map<string, unknown>(all.map((f: any) => [String(f.target).replace(/^\$/, ""), f.initial]));
    view.blocks = (view.blocks as Block[]).map((b: any) => {
      const key = String(b?.block_id ?? "").replace(/^\$/, "");
      if (b?.type !== "input" || !(key in userFields)) return b;
      const multi = userFields[key] === true;
      const initial = initials.get(key);
      const ids = (Array.isArray(initial) ? initial : [initial]).map(String).filter((u) => USER_ID.test(u));
      const label = String(b.label?.text ?? "People");
      const element = {
        type: multi ? "multi_users_select" : "users_select",
        action_id: b.element?.action_id ?? b.block_id,
        placeholder: { type: "plain_text", text: label.slice(0, 150) },
        ...(multi ? (ids.length ? { initial_users: ids } : {}) : ids.length ? { initial_user: ids[0] } : {}),
      };
      return { ...b, element };
    });
  }
  const optional = new Set<string>((spec as any).optional ?? []);
  if (optional.size) {
    view.blocks = (view.blocks as Block[]).map((b: any) => (b?.type === "input" && optional.has(String(b.block_id ?? "").replace(/^\$/, "")) ? { ...b, optional: true } : b));
  }
  if (notices.length) {
    const inputs: Block[] = view.blocks;
    const at = (i: number) => notices.filter((n) => n.before === i).map((n) => blocks.alert(n.text, n.level as AlertLevel));
    view.blocks = [...inputs.flatMap((b, i) => [...at(i), b]), ...notices.filter((n) => n.before >= inputs.length).map((n) => blocks.alert(n.text, n.level as AlertLevel))];
  }
  view.blocks = sanitize(view.blocks, "modal");
  return view;
}
