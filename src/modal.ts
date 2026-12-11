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

/**
 * Split text into pieces of at most `max` characters. Each cut falls at a blank line when there is one in
 * reach, else at a newline, else at a space; only text with none of those is cut mid-word (never inside a
 * surrogate pair). Whitespace at a cut is dropped and empty pieces are skipped.
 */
export function splitText(text: string, max = SECTION_MAX): string[] {
  const out: string[] = [];
  let rest = text.replace(/\r\n?/g, "\n").trim();
  while (rest.length > max) {
    const window = rest.slice(0, max + 1); // the char after the window may itself be the separator
    let at = Math.max(window.lastIndexOf("\n\n"), 0);
    if (at === 0) at = Math.max(window.lastIndexOf("\n"), 0);
    if (at === 0) at = Math.max(window.lastIndexOf(" "), 0);
    if (at === 0) {
      at = max;
      const c = rest.charCodeAt(at - 1);
      if (c >= 0xd800 && c <= 0xdbff) at--;
    }
    const piece = rest.slice(0, at).trim();
    if (piece) out.push(piece);
    rest = rest.slice(at).trim();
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
