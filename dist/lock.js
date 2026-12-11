import { isReadOnlySpec } from "./types.js";
const plain = (o) => (typeof o?.text === "string" ? o.text : undefined);
const md = (text) => ({ type: "mrkdwn", text });
/** Option text, typed text and labels are plain text; escape them before they go into mrkdwn. */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** What an input currently shows as chosen, as mrkdwn. Undefined if it isn't an input. */
function chosen(el) {
    const optionText = (o) => esc(String(plain(o?.text) ?? o?.value ?? ""));
    switch (el.type) {
        case "checkboxes":
        case "multi_static_select":
        case "multi_external_select":
            return (el.initial_options ?? []).map(optionText).join(", ");
        case "static_select":
        case "external_select":
        case "radio_buttons":
        case "overflow":
            return el.initial_option ? optionText(el.initial_option) : "";
        case "datepicker":
            return el.initial_date ?? "";
        case "timepicker":
            return el.initial_time ?? "";
        case "datetimepicker":
            return el.initial_date_time ? `<!date^${el.initial_date_time}^{date_short_pretty} at {time}|${el.initial_date_time}>` : "";
        case "users_select":
            return el.initial_user ? `<@${el.initial_user}>` : "";
        case "multi_users_select":
            return (el.initial_users ?? []).map((u) => `<@${u}>`).join(", ");
        case "channels_select":
            return el.initial_channel ? `<#${el.initial_channel}>` : "";
        case "multi_channels_select":
            return (el.initial_channels ?? []).map((c) => `<#${c}>`).join(", ");
        case "conversations_select":
            return el.initial_conversation ? `<#${el.initial_conversation}>` : "";
        case "multi_conversations_select":
            return (el.initial_conversations ?? []).map((c) => `<#${c}>`).join(", ");
        case "plain_text_input":
        case "number_input":
        case "email_text_input":
        case "url_text_input":
            return esc(String(el.initial_value ?? ""));
        default:
            return undefined;
    }
}
/** Slack takes at most 3000 characters in a section's text. */
const SECTION_MAX = 3000;
/**
 * Shorten mrkdwn text to `max` characters with an ellipsis, never cutting inside an `&lt;`-style escape,
 * an open `<...>` token (mention, date, link) or a surrogate pair.
 */
function clipEscaped(escaped, max) {
    if (escaped.length <= max)
        return escaped;
    let cut = escaped.slice(0, Math.max(0, max - 1));
    const amp = cut.lastIndexOf("&");
    if (amp >= 0 && !cut.slice(amp).includes(";") && cut.length - amp < 6)
        cut = cut.slice(0, amp);
    const open = cut.lastIndexOf("<");
    if (open >= 0 && !cut.slice(open).includes(">"))
        cut = cut.slice(0, open);
    if (/[\uD800-\uDBFF]$/.test(cut))
        cut = cut.slice(0, -1);
    return `${cut}…`;
}
const line = (label, value) => {
    const head = `*${label ? clipEscaped(esc(label), 100) : "Chosen"}:* `;
    return head + clipEscaped(value || "none", SECTION_MAX - head.length);
};
/** Sections for lines of summary text, each section's text within Slack's limit. */
function summarySections(lines) {
    const out = [];
    let cur = "";
    for (const l of lines) {
        if (cur && cur.length + 1 + l.length > SECTION_MAX) {
            out.push({ type: "section", text: md(cur) });
            cur = l;
        }
        else
            cur = cur ? `${cur}\n${l}` : l;
    }
    if (cur)
        out.push({ type: "section", text: md(cur) });
    return out;
}
/** Slack date token, so each reader sees their own local time. */
export function dateToken(iso) {
    const d = new Date(iso);
    const unix = Math.floor(d.getTime() / 1000);
    const fallback = `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
    return `<!date^${unix}^{date_short_pretty} at {time}|${fallback}>`;
}
const label = (el) => plain(el?.text) ?? "";
const isLink = (el) => el?.type === "button" && !!el.url;
/** Action ids that stay live on a locked card: the open buttons of Details (read-only forms). */
export function readOnlyIds(forms) {
    return new Set(Object.entries(forms ?? {}).filter(([, spec]) => isReadOnlySpec(spec)).map(([id]) => `form:${id}`));
}
/** One block with its live controls replaced. May return zero, one or two blocks. */
function freezeBlock(block, live) {
    switch (block.type) {
        case "actions": {
            const keep = [];
            const lines = [];
            for (const el of block.elements ?? []) {
                if (isLink(el) || (el?.type === "button" && live.has(el.action_id)))
                    keep.push(el);
                else {
                    const value = chosen(el);
                    if (value !== undefined)
                        lines.push(line(plain(el.placeholder), value));
                }
            }
            return [...(keep.length ? [{ ...block, elements: keep }] : []), ...summarySections(lines)];
        }
        case "input": {
            const value = chosen(block.element ?? {});
            return value !== undefined ? [{ type: "section", text: md(line(plain(block.label), value)) }] : [];
        }
        case "section": {
            if (!block.accessory?.action_id || isLink(block.accessory))
                return [block];
            const { accessory, ...rest } = block;
            const value = chosen(accessory);
            return [rest, ...(value !== undefined ? [{ type: "section", text: md(line(plain(accessory.placeholder), value)) }] : [])];
        }
        case "card": {
            const { actions, ...rest } = block;
            const links = (actions ?? []).filter(isLink);
            return [links.length ? { ...rest, actions: links } : rest];
        }
        case "carousel":
            return [{ ...block, elements: (block.elements ?? []).flatMap((b) => freezeBlock(b, live)) }];
        case "container":
            return [{ ...block, child_blocks: (block.child_blocks ?? []).flatMap((b) => freezeBlock(b, live)) }];
        case "layout":
            // A layout item holds one block, so keep the frozen block itself and drop any "chosen" line.
            return [
                {
                    ...block,
                    rows: (block.rows ?? []).map((r) => ({
                        ...r,
                        items: (r.items ?? []).flatMap((it) => {
                            const [first] = freezeBlock(it.block ?? {}, live);
                            return first ? [{ ...it, block: first }] : [];
                        }),
                    })),
                },
            ];
        case "data_table":
            return [
                {
                    ...block,
                    rows: (block.rows ?? []).map((row) => row.map((c) => (c?.type === "action_cell" && !isLink(c.element) ? { type: "raw_text", text: label(c.element) } : c))),
                },
            ];
        default:
            return [block];
    }
}
/** Blocks with every live control replaced by what was chosen. Link buttons and feedback stay. */
export function freeze(blocks, keep = new Set()) {
    return blocks.flatMap((b) => freezeBlock(b, keep));
}
/**
 * A card frozen after a submit-style click: buttons and inputs are replaced
 * with what was chosen, link buttons, feedback buttons and Details buttons stay (`keep`), and a footer
 * says who did it and when.
 */
export function lockedBlocks(blocks, lock, opts = {}) {
    const out = freeze(blocks, opts.keep);
    if (opts.closedNote !== undefined) {
        out.push({ type: "context", elements: [md(esc(opts.closedNote))] });
        return out;
    }
    const what = lock.label ? `${esc(lock.label)} pressed` : "Submitted";
    out.push({ type: "context", elements: [md(`${what} by <@${lock.by}> at ${dateToken(lock.at)}`)] });
    if (opts.note)
        out.push({ type: "context", elements: [md(opts.note)] });
    return out;
}
//# sourceMappingURL=lock.js.map