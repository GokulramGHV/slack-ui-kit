import { inputValue, viewValues as openuiViewValues } from "@openuidev/channels/slack";
import { USER_ID } from "./ids.js";
import { isAllowed, refusalText, ruleFor } from "./access.js";
import { isReadOnlySpec } from "./types.js";
/** Whether this click freezes the card under its lock policy. */
function locks(card, click, kind) {
    const submitStyle = kind === "button" || (kind === "form" && !!click.submit);
    const policy = card.access.lock ?? "buttons";
    if (policy === "never")
        return false;
    if (policy !== "buttons" && card.trusted)
        return policy.ids.includes(click.actionId);
    return submitStyle; // "buttons", or an id list on an untrusted card (ignored)
}
/**
 * Decide what a click means: ignore, already locked, deny, open a form, or
 * apply. Makes no Slack calls; the only outside call is the group lookup.
 */
export async function decide(click, card, ctx = {}) {
    if (click.url)
        return { type: "ignore", click, reason: "link" };
    const kind = card.controls[click.actionId];
    if (!kind)
        return { type: "ignore", click, reason: "unknown-control" };
    if (kind === "form") {
        // Details: a read-only modal anyone may open, on any card, locked or not. It sends nothing and changes nothing.
        const spec = card.forms[click.actionId.slice("form:".length)];
        if (isReadOnlySpec(spec)) {
            if (click.submit)
                return { type: "ignore", click, reason: "unknown-control" };
            return { type: "open-form", click, formId: click.actionId.slice("form:".length) };
        }
    }
    if (card.locked && kind !== "feedback")
        return { type: "locked", click };
    const rule = ruleFor(card, { id: click.actionId, kind });
    // card.state is the state before this click's own changes, so a click can't name who may act.
    if (!(await isAllowed(rule, click.user, card.owner, ctx.resolveGroup, card.state))) {
        return { type: "deny", click, kind, rule, message: refusalText(rule, card.owner, card.state) };
    }
    if (kind === "form" && !click.submit)
        return { type: "open-form", click, formId: click.actionId.slice("form:".length) };
    const notify = kind !== "input" || ctx.events === "all";
    return { type: "apply", click, kind, lock: kind !== "feedback" && locks(card, click, kind), notify };
}
/**
 * The value an input element holds, as it is saved into $state. OpenUI's inputValue, plus number inputs
 * (a number, or null when cleared) and search dropdowns (items { value, label }; an array for the multi one).
 */
export function elementValue(action) {
    switch (action?.type) {
        case "users_select":
            return USER_ID.test(String(action.selected_user ?? "")) ? action.selected_user : "";
        case "multi_users_select":
            return (action.selected_users ?? []).filter((u) => USER_ID.test(String(u)));
        case "number_input": {
            const v = action.value;
            if (v === "" || v == null)
                return null;
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
        }
        case "external_select": {
            const o = action.selected_option;
            return o ? { value: o.value, label: o.text?.text ?? o.value } : null;
        }
        case "multi_external_select":
            return (action.selected_options ?? []).map((o) => ({ value: o.value, label: o.text?.text ?? o.value }));
        default:
            return inputValue(action);
    }
}
/**
 * Values of a submitted modal's fields: OpenUI's, plus people pickers. A picker's value must look like a Slack
 * user id (a list of them for the multi picker), or the field counts as empty ("" or []).
 */
export function viewValues(view) {
    const patch = openuiViewValues(view);
    const state = view?.state?.values ?? {};
    for (const blockId of Object.keys(state)) {
        for (const actionId of Object.keys(state[blockId])) {
            const el = state[blockId][actionId];
            if (el?.type === "users_select")
                patch[actionId] = USER_ID.test(String(el.selected_user ?? "")) ? el.selected_user : "";
            else if (el?.type === "multi_users_select")
                patch[actionId] = (el.selected_users ?? []).filter((u) => USER_ID.test(String(u)));
        }
    }
    return patch;
}
/** Shown text of the options an input element has chosen. Undefined when it has none. */
function chosenLabels(el) {
    const text = (o) => (typeof o?.text?.text === "string" ? o.text.text : undefined);
    switch (el?.type) {
        case "static_select":
        case "external_select":
        case "radio_buttons":
        case "overflow":
            return text(el.selected_option);
        case "multi_static_select":
        case "multi_external_select":
        case "checkboxes": {
            const all = (el.selected_options ?? []).map(text).filter((t) => t !== undefined);
            return all.length ? all : undefined;
        }
        default:
            return undefined;
    }
}
/** Labels for the fields of a submitted modal, keyed like the submit values. Undefined when none. */
function viewLabels(view, values) {
    const out = {};
    const state = view?.state?.values ?? {};
    for (const blockId of Object.keys(state)) {
        for (const actionId of Object.keys(state[blockId])) {
            if (!(actionId in values))
                continue;
            const l = chosenLabels(state[blockId][actionId]);
            if (l !== undefined)
                out[actionId] = l;
        }
    }
    return Object.keys(out).length ? out : undefined;
}
/** Read a block_actions payload. Undefined when it has no message, user or action. */
export function clickFromAction(payload) {
    const action = payload?.actions?.[0];
    const channel = payload?.channel?.id ?? payload?.container?.channel_id;
    const ts = payload?.message?.ts ?? payload?.container?.message_ts;
    const user = payload?.user?.id;
    if (!action?.action_id || !channel || !ts || !user)
        return undefined;
    const value = action.type === "button" || action.type === "feedback_buttons" ? action.value : elementValue(action);
    const chosen = action.type === "button" || action.type === "feedback_buttons" ? undefined : chosenLabels(action);
    return {
        channel,
        ts,
        triggerId: payload.trigger_id,
        click: {
            user,
            actionId: action.action_id,
            label: action.text?.text,
            value,
            ...(chosen !== undefined ? { labels: { [action.action_id]: chosen } } : {}),
            url: !!action.url,
            elementType: action.type,
        },
    };
}
/** Read a view_submission payload. Undefined when the form isn't one of ours. */
export function clickFromSubmission(payload, opts) {
    const view = payload?.view;
    const user = payload?.user?.id;
    if (!view || view.callback_id !== opts.callbackId || !user)
        return undefined;
    let meta;
    try {
        meta = opts.unwrapMeta(view.private_metadata ?? "");
    }
    catch {
        return undefined;
    }
    const { channel, ts, formId } = meta ?? {};
    if (typeof channel !== "string" || typeof ts !== "string" || typeof formId !== "string")
        return undefined;
    const values = viewValues(view);
    const labels = viewLabels(view, values);
    return {
        channel,
        ts,
        click: { user, actionId: `form:${formId}`, ...(labels ? { labels } : {}), submit: { formId, values } },
    };
}
//# sourceMappingURL=decide.js.map