import { type FormSpec } from "./types.js";
/**
 * Split text into pieces of at most `max` characters. Each cut falls at a blank line (when in the second half of
 * the piece), else a newline, else a space; only text with none of those is cut mid-word (never inside a surrogate
 * pair or a `<...>` link). A ``` code block left open at a cut is closed there and reopened at the start of the next
 * piece. Whitespace at a cut is dropped and empty pieces are skipped.
 */
export declare function splitText(text: string, max?: number): string[];
/**
 * The modal Details opens: a title, a Close button, and the body as mrkdwn sections. No submit, no inputs, and
 * no callback id or hidden data, so nothing is ever sent to the bot. Over 100 blocks the text is cut with a note.
 */
export declare function detailsModal(spec: FormSpec): Record<string, any>;
/**
 * The modal a form opens: OpenUI's modal, with any Alert notices put back in
 * their places among the fields, fields named in `optional` marked optional,
 * dropdowns with no options left out, cleaned and capped for a modal.
 */
export declare function formModal(spec: FormSpec, privateMetadata: string, callbackId: string): Record<string, any>;
