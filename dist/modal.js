import { buildModal } from "@openuidev/channels/slack";
import { blocks } from "./blocks.js";
import { USER_ID } from "./ids.js";
import { decodePlainText, sanitize } from "./sanitize.js";
/** A Select or MultiSelect with no options: OpenUI would swap in a text box, so it is left out. */
const noOptions = (f) => (f.kind === "select" || f.kind === "multiselect") && !(f.options ?? []).length;
/**
 * The modal a form opens: OpenUI's modal, with any Alert notices put back in
 * their places among the fields, fields named in `optional` marked optional,
 * dropdowns with no options left out, cleaned and capped for a modal.
 */
export function formModal(spec, privateMetadata, callbackId) {
    const all = (spec.fields ?? []);
    const kept = all.filter((f) => !noOptions(f));
    // A notice sits before a field index; count only the fields that stay before it.
    const notices = (spec.notices ?? []).map((n) => ({
        ...n,
        before: all.slice(0, n.before).filter((f) => !noOptions(f)).length,
    }));
    const view = decodePlainText(buildModal({ ...spec, fields: kept }, privateMetadata));
    view.callback_id = callbackId;
    // People pickers went through OpenUI as text fields: put Slack's pickers in their place.
    const userFields = spec.userFields ?? {};
    if (Object.keys(userFields).length) {
        const initials = new Map(all.map((f) => [String(f.target).replace(/^\$/, ""), f.initial]));
        view.blocks = view.blocks.map((b) => {
            const key = String(b?.block_id ?? "").replace(/^\$/, "");
            if (b?.type !== "input" || !(key in userFields))
                return b;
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
    const optional = new Set(spec.optional ?? []);
    if (optional.size) {
        view.blocks = view.blocks.map((b) => (b?.type === "input" && optional.has(String(b.block_id ?? "").replace(/^\$/, "")) ? { ...b, optional: true } : b));
    }
    if (notices.length) {
        const inputs = view.blocks;
        const at = (i) => notices.filter((n) => n.before === i).map((n) => blocks.alert(n.text, n.level));
        view.blocks = [...inputs.flatMap((b, i) => [...at(i), b]), ...notices.filter((n) => n.before >= inputs.length).map((n) => blocks.alert(n.text, n.level))];
    }
    view.blocks = sanitize(view.blocks, "modal");
    return view;
}
//# sourceMappingURL=modal.js.map