/**
 * OpenUI components for the newer Slack blocks. Each one calls a plain builder
 * from ./blocks.ts. createSlackKit adds them to the library by default.
 */
import { USER_ID } from "./ids.js";
import { defineBlockComponent } from "@openuidev/channels";
import { library as stock } from "@openuidev/channels/slack";
import { markReactive } from "@openuidev/lang-core";
import { z } from "zod";
import { blocks, clipTo } from "./blocks.js";
/** Marks a prop as bound to a $variable, as OpenUI does for its own inputs. */
const reactive = (schema) => {
    markReactive(schema);
    return schema;
};
const text = (v) => (v == null ? "" : String(v));
const optional = (v) => (v == null || v === "" ? undefined : String(v));
export const Source = defineBlockComponent({
    name: "Source",
    description: "A link shown under a TaskCard: Source(label, url).",
    props: z.object({ label: z.string(), url: z.string() }),
    render: () => [],
});
export const TaskCard = defineBlockComponent({
    name: "TaskCard",
    description: 'One task with a status, shown as a compact line that opens to show details. status is "pending", "in_progress", "complete" or "error". Optional: details and output (text; <@U123> mentions work), sources (a list of Source). Use inside a Plan, or alone for a single task.',
    props: z.object({
        title: z.string(),
        status: z.string(),
        details: z.string().nullable().optional(),
        output: z.string().nullable().optional(),
        sources: z.array(Source.ref).nullable().optional(),
    }),
    render: ({ props, node, ctx }) => {
        if (!text(props.title).trim())
            return [];
        const task = blocks.taskCard(taskFrom(props, ctx.idFor(node, "task")));
        // Slack refuses a lone task_card with status "pending" but accepts it inside a plan.
        return [task.status === "pending" ? { type: "plan", title: task.title, tasks: [task] } : task];
    },
});
function taskFrom(p, id) {
    return {
        id,
        title: text(p.title),
        status: text(p.status),
        details: optional(p.details),
        output: optional(p.output),
        sources: (p.sources ?? []).map((s) => ({ label: text(s?.props?.label), url: text(s?.props?.url) })),
    };
}
export const Plan = defineBlockComponent({
    name: "Plan",
    description: "A titled checklist of tasks with live status, for showing progress. Update a task's status by changing state. e.g. Plan(\"Release\", [TaskCard(\"Build\", \"complete\"), TaskCard(\"Deploy\", \"in_progress\")]). Up to 50 tasks.",
    props: z.object({ title: z.string(), tasks: z.array(TaskCard.ref) }),
    render: ({ props, ctx }) => {
        const tasks = (props.tasks ?? [])
            .filter((n) => n?.props && text(n.props.title).trim())
            .map((n) => taskFrom(n.props, ctx.idFor(n, "task")));
        return tasks.length ? [blocks.plan(text(props.title), tasks)] : [];
    },
});
/** OpenUI's walk, typed as Slack blocks. */
const walk = (ctx, nodes) => ctx.walk(nodes);
const isElement = (n) => !!n && typeof n === "object" && n.type === "element";
/** Replaces OpenUI's Table: same output for text cells, plus number cells and alignment. */
export const Table = defineBlockComponent({
    name: "Table",
    description: 'A table. headers are the column titles; rows is an array of rows, each an array of cells (text, or numbers for numeric columns). Optional align: one of "left", "center", "right" per column. e.g. Table(["Title", "Points"], [["Fix login", 3], ["Write docs", 1]], ["left", "right"]). Optional rich (true): text cells use Slack markup (<https://x|label> links, <@U123> mentions, :emoji:, *bold*, _italic_, `code`); optional wrap: true per column to wrap long text. e.g. Table(["Repo", "Status"], [["*api* <https://x/1|#1>", ":dot-green: deployed"]], ["left", "left"], true, [false, true]).',
    props: z.object({
        headers: z.array(z.string()),
        rows: z.array(z.array(z.union([z.string(), z.number()]))),
        align: z.array(z.string()).nullable().optional(),
        rich: z.boolean().nullable().optional(),
        wrap: z.array(z.boolean()).nullable().optional(),
    }),
    render: ({ props }) => {
        const headers = (props.headers ?? []).map(text);
        const rows = (props.rows ?? []).map((r) => (Array.isArray(r) ? r : []).map((c) => (typeof c === "number" ? c : text(c))));
        if (!headers.length && !rows.length)
            return [];
        return [blocks.table(headers, rows, { align: (props.align ?? undefined), wrap: props.wrap ?? undefined, rich: props.rich === true })];
    },
});
export const DataTable = defineBlockComponent({
    name: "DataTable",
    description: 'A large table Slack can search, page and expand. Use for many rows; use Table for a few. Cells are text, numbers, or a Button. A Button in a row should @Set a $variable naming that row, so the bot knows which row was pressed: ["api", 12, Button("Diff", Action([@Set($repo, "api")]))]. Optional pageSize. Not inside a Form. Max 200 rows, 20 columns.',
    props: z.object({
        caption: z.string(),
        headers: z.array(z.string()),
        rows: z.array(z.array(z.union([z.string(), z.number(), stock.components.Button.ref, stock.components.LinkButton.ref]))),
        pageSize: z.number().nullable().optional(),
    }),
    render: ({ props, ctx }) => {
        const caption = text(props.caption);
        const rows = (props.rows ?? []).map((r) => (Array.isArray(r) ? r : []).map((c) => (isElement(c) ? (walk(ctx, c)[0] ?? "") : typeof c === "number" ? c : text(c))));
        if (!caption.trim() || !rows.length)
            return [];
        return [blocks.dataTable(caption, (props.headers ?? []).map(text), rows, { pageSize: props.pageSize ?? undefined })];
    },
});
const S = stock.components;
const buttonRefs = [S.Button.ref, S.LinkButton.ref];
export const Card = defineBlockComponent({
    name: "Card",
    description: 'A card with a title, optional body text and up to 3 buttons (more than 3 fails the render). Use several in a Carousel. Args in order: title, body?, actions?, subtitle? (a line under the title, 150 characters), subtext? (small text under the body, 200 characters), icon? (an image URL). Title and subtitle are clipped at 150 characters, body and subtext at 200; Slack markdown works in all four. Use null to skip an optional arg you do not need. A Button on a card should @Set a $variable naming that card, so the bot knows which one was pressed: Card("api", "12 commits ahead", [Button("Open", Action([@Set($picked, "api")]))], "main branch", "updated 2h ago", "https://example.com/api.png").',
    props: z.object({
        title: z.string(),
        body: z.string().nullable().optional(),
        actions: z.array(z.union(buttonRefs)).nullable().optional(),
        subtitle: z.string().nullable().optional(),
        subtext: z.string().nullable().optional(),
        icon: z.string().nullable().optional(),
    }),
    render: ({ props, ctx }) => {
        if (!text(props.title).trim())
            return [];
        return [
            blocks.card({
                title: text(props.title),
                body: optional(props.body),
                actions: walk(ctx, props.actions ?? []),
                subtitle: optional(props.subtitle),
                subtext: optional(props.subtext),
                icon: optional(props.icon),
            }),
        ];
    },
});
export const Carousel = defineBlockComponent({
    name: "Carousel",
    description: "1 to 10 Cards side by side that scroll sideways. e.g. Carousel([Card(...), Card(...)]).",
    props: z.object({ cards: z.array(Card.ref) }),
    render: ({ props, ctx }) => {
        const cards = walk(ctx, props.cards ?? []);
        return cards.length ? [blocks.carousel(cards)] : [];
    },
});
export const Tag = defineBlockComponent({
    name: "Tag",
    description: 'One colored label inside Tags. color: "gray", "brown", "purple", "indigo", "blue", "green", "yellow", "orange" or "red".',
    props: z.object({ text: z.string(), color: z.string().nullable().optional() }),
    render: () => [],
});
export const Tags = defineBlockComponent({
    name: "Tags",
    description: 'A row of colored labels, e.g. for statuses: Tags([Tag("ready", "green"), Tag("skipped", "orange")]).',
    props: z.object({ tags: z.array(Tag.ref) }),
    render: ({ props }) => {
        const list = (props.tags ?? []).map((n) => ({ text: text(n?.props?.text), color: optional(n?.props?.color) })).filter((t) => t.text.trim());
        return list.length ? [blocks.tags(list)] : [];
    },
});
export const Layout = defineBlockComponent({
    name: "Layout",
    description: 'A grid of Sections: 1 to 5 rows of 1 to 3 Sections each, with an optional line between rows. Use for side by side facts: Layout("Summary", [[Section("*Stage*\\nBuild"), Section("*Services*\\n3")]], true).',
    props: z.object({
        label: z.string(),
        rows: z.array(z.array(z.union([S.Section.ref, S.Fields.ref]))),
        gridLines: z.boolean().nullable().optional(),
    }),
    render: ({ props, ctx }) => {
        const rows = (props.rows ?? []).map((r) => walk(ctx, Array.isArray(r) ? r : [])).filter((r) => r.length);
        return rows.length ? [blocks.layout(text(props.label), rows, { gridLines: !!props.gridLines })] : [];
    },
});
export const Feedback = defineBlockComponent({
    name: "Feedback",
    description: 'Thumbs up and down buttons so readers can rate an answer. Anyone may press them by default and they never lock the card. Optional labels: Feedback("Helpful", "Not helpful").',
    props: z.object({ positive: z.string().nullable().optional(), negative: z.string().nullable().optional() }),
    render: ({ props, node, ctx }) => [
        blocks.feedback({ actionId: ctx.idFor(node, "feedback"), positive: optional(props.positive), negative: optional(props.negative) }),
    ],
});
export const Alert = defineBlockComponent({
    name: "Alert",
    description: 'A notice shown inside a Form, above or between fields. level: "info", "warning", "error" or "success". e.g. Alert("This cannot be undone.", "warning").',
    props: z.object({ text: z.string(), level: z.string().nullable().optional() }),
    render: () => [],
});
/**
 * OpenUI's UserSelect and MultiUserSelect, kept as they are in an Actions row (Slack's own picker, no extra input
 * block), with a valid-id check on what they show, and now also allowed in a Form (shown in the modal).
 */
/** A picker's initial value is shown only when it looks like a Slack user id. */
function cleanPicker(el) {
    // Slack allows 150 characters in a placeholder; OpenUI keeps the whole name.
    if ((el?.type === "users_select" || el?.type === "multi_users_select") && typeof el.placeholder?.text === "string" && el.placeholder.text.length > 150) {
        el = { ...el, placeholder: { ...el.placeholder, text: el.placeholder.text.slice(0, 150) } };
    }
    if (el?.type === "users_select" && el.initial_user && !USER_ID.test(String(el.initial_user))) {
        const { initial_user: _drop, ...rest } = el;
        return rest;
    }
    if (el?.type === "multi_users_select" && el.initial_users) {
        const ids = el.initial_users.filter((u) => USER_ID.test(String(u)));
        const { initial_users: _drop, ...rest } = el;
        return ids.length ? { ...rest, initial_users: ids } : rest;
    }
    return el;
}
function userPicker(stock, multi) {
    const description = multi
        ? `${stock.description} Also works inside a Form: MultiUserSelect("Team", $team). The list holds Slack user ids; ids that do not look like one are ignored.`
        : `${stock.description} Also works inside a Form: UserSelect("Co-owner", $coOwner). $var holds one Slack user id, or "" while nobody is chosen; a value that does not look like a Slack user id counts as nobody.`;
    return defineBlockComponent({
        name: stock.name ?? (multi ? "MultiUserSelect" : "UserSelect"),
        description,
        props: stock.props,
        render: (a) => stock.component(a).map(cleanPicker),
    });
}
export const UserSelect = userPicker(S.UserSelect, false);
export const MultiUserSelect = userPicker(S.MultiUserSelect, true);
/**
 * Replaces OpenUI's Form: the same, plus Alert among the fields and a list of optional fields.
 * Alerts are saved on the form spec as `notices`, optional field names (without `$`) as `optional`.
 */
export const Form = defineBlockComponent({
    name: "Form",
    description: `${S.Form.description} Fields may include an Alert for a warning or note. Every field must be filled to submit, except those named in the fifth argument, a list of $variable names without the $: Form("Edit", "Save", [TextInput("Title", $title), NumberInput("Points", $points)], null, ["points"]). A Select or MultiSelect with no options is left out of the form.`,
    props: z.object({
        title: z.string(),
        submit: z.string(),
        fields: z.array(z.union([
            S.TextInput.ref,
            S.TextArea.ref,
            S.NumberInput.ref,
            S.EmailInput.ref,
            S.URLInput.ref,
            S.Select.ref,
            S.MultiSelect.ref,
            S.DatePicker.ref,
            S.TimePicker.ref,
            S.DateTimePicker.ref,
            S.UserSelect.ref,
            S.MultiUserSelect.ref,
            Alert.ref,
        ])),
        action: z.any().optional(),
        optional: z.array(z.string()).nullable().optional(),
    }),
    render: ({ props, node, ctx }) => {
        const notices = [];
        const inputs = [];
        // A people picker goes through OpenUI's form as a text field (same label and binding), and is turned into the
        // Slack picker when the modal is built: its target is listed in `userFields` (true: several people).
        const userFields = {};
        for (const f of props.fields ?? []) {
            const tn = f?.typeName;
            if (tn === "UserSelect" || tn === "MultiUserSelect") {
                const multi = tn === "MultiUserSelect";
                const p = f.props ?? {};
                const bound = multi ? p.values : p.value;
                const target = ctx.bindTarget(bound);
                if (target)
                    userFields[String(target).replace(/^\$/, "")] = multi;
                inputs.push({ ...f, typeName: "TextInput", props: { label: p.name, value: bound } });
            }
            else if (tn === "Alert") {
                const t = text(f.props?.text);
                if (t.trim())
                    notices.push({ before: inputs.length, text: t, ...(optional(f.props?.level) ? { level: text(f.props.level) } : {}) });
            }
            else
                inputs.push(f);
        }
        const optionalNames = (props.optional ?? []).map((n) => text(n).replace(/^\$/, "")).filter(Boolean);
        const extra = { ...(notices.length ? { notices } : {}), ...(optionalNames.length ? { optional: optionalNames } : {}), ...(Object.keys(userFields).length ? { userFields } : {}) };
        const inner = Object.keys(extra).length ? { ...ctx, registerForm: (id, spec) => ctx.registerForm(id, { ...spec, ...extra }) } : ctx;
        const { optional: _optional, ...stock } = props;
        return S.Form.component({ props: { ...stock, fields: inputs }, node, ctx: inner });
    },
});
/**
 * A button that opens a read-only modal: Details(label, title, body). Saved as a form-like spec with a `readOnly`
 * flag, the evaluated title and the body, so it opens through the same path as a Form (decide, then views.open).
 * It has no fields and no submit; pressing it sends nothing to the bot and never locks or changes the card.
 */
export const Details = defineBlockComponent({
    name: "Details",
    description: 'A button that opens a read-only modal showing text, for the full text of something a card shows briefly: Details("Details", "Draft", $full). label is the button text, title the modal title (up to 24 characters), body the text (Slack markdown, any length; long text is split into sections and cut after about 100 sections). Anyone can open it, even on a locked card. It sends nothing to the bot. Goes in an Actions row, next to buttons.',
    props: z.object({ label: z.string(), title: z.string(), body: z.string() }),
    render: ({ props, node, ctx }) => {
        const id = ctx.idFor(node, "form");
        const label = text(props.label).trim() || "Details";
        ctx.registerForm(id, { title: text(props.title), submit: "", fields: [], readOnly: true, body: text(props.body) });
        return [{ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: clipTo(label, 75) }, action_id: `form:${id}` }] }];
    },
});
const isHttps = (u) => typeof u === "string" && /^https:\/\/\S+$/i.test(u.trim());
/**
 * Replaces OpenUI's Context: the same small muted line, plus an optional icon before the text.
 * Context(text, imageUrl, imageAlt): the icon shows only for a non-empty https URL. A list of Image (OpenUI's
 * own second argument) still works.
 */
export const Context = defineBlockComponent({
    name: "Context",
    description: 'Small muted helper text, e.g. a timestamp or footnote: Context("Created from a thread"). Optional icon shown before the text: Context(text, imageUrl, imageAlt), imageUrl an https URL (anything else shows text only), imageAlt its description (default "icon").',
    props: z.object({
        text: z.string(),
        imageUrl: z.union([z.string(), z.array(S.Image.ref)]).nullable().optional(),
        imageAlt: z.string().nullable().optional(),
    }),
    render: ({ props }) => {
        const p = props;
        // Slack takes an image_url of at most 3000 characters and an alt_text of at most 2000; a longer URL leaves the image out.
        const icon = (url, alt) => (url.length > 3000 ? [] : [{ type: "image", image_url: url, alt_text: clipTo(alt, 2000) }]);
        const icons = Array.isArray(p.imageUrl)
            ? p.imageUrl.slice(0, 9).flatMap((img) => icon(text(img?.props?.url), text(img?.props?.alt) || "image"))
            : isHttps(p.imageUrl)
                ? icon(p.imageUrl.trim(), optional(p.imageAlt)?.trim() || "icon")
                : [];
        return [{ type: "context", elements: [...icons, { type: "mrkdwn", text: text(p.text) }] }];
    },
});
export const Option = defineBlockComponent({
    name: "Option",
    description: "An option inside a Select, MultiSelect, Radio, Checkboxes, or Overflow: Option(value, label, description?). The optional description (up to 75 characters) is shown under the label in Radio and Checkboxes only; other inputs ignore it.",
    props: z.object({ value: z.string(), label: z.string(), description: z.string().nullable().optional() }),
    render: () => [],
});
const optionRefs = z.array(Option.ref);
/** Slack takes at most 75 characters in an option description. */
const clip = (t) => (t.length > 75 ? `${t.slice(0, 74)}…` : t);
/** Run OpenUI's own Radio or Checkboxes, then add each Option's description to the Slack option. */
function withDescriptions(stockComponent, name) {
    return defineBlockComponent({
        name,
        description: stockComponent.description,
        // The stock props keep the reactive $variable binding; only the options now point at the kit's Option.
        props: z.object({ ...stockComponent.props.shape, options: optionRefs }),
        render: ({ props, node, ctx }) => {
            const out = stockComponent.component({ props, node, ctx });
            const list = props.options ?? [];
            const describe = (o, i) => {
                const d = optional(list[i]?.props?.description)?.trim();
                return d ? { ...o, description: { type: "plain_text", text: clip(d) } } : o;
            };
            const fix = (el) => {
                if (!el || typeof el !== "object")
                    return el;
                if (el.type !== "radio_buttons" && el.type !== "checkboxes")
                    return el;
                const options = el.options ?? [];
                const withD = options.map(describe);
                const byValue = (o) => withD.find((x) => x.value === o.value) ?? o;
                return {
                    ...el,
                    options: withD,
                    ...(el.initial_option ? { initial_option: byValue(el.initial_option) } : {}),
                    ...(el.initial_options ? { initial_options: el.initial_options.map(byValue) } : {}),
                };
            };
            // OpenUI returns the bare input element; Root, Actions or Form wrap it in a block later.
            return out.map(fix);
        },
    });
}
export const Radio = withDescriptions(S.Radio, "Radio");
export const Checkboxes = withDescriptions(S.Checkboxes, "Checkboxes");
/**
 * Replaces OpenUI's NumberInput only to say it also works in Actions. The props are OpenUI's own, so
 * the $variable binding is kept. It renders nothing itself: Form and Actions read it.
 */
export const NumberInput = defineBlockComponent({
    name: "NumberInput",
    description: "A whole-number field bound to a $variable, inside a Form (shown in the modal) or inside Actions (an input on the message that saves when the user presses Enter). e.g. NumberInput(\"Points\", $points).",
    props: S.NumberInput.props,
    render: () => [],
});
/**
 * Replaces OpenUI's TextInput (one line) and TextArea (several lines) to say they also work in Actions,
 * with an optional placeholder and maximum length. In Actions the text box has no dispatch_action: Slack
 * sends nothing while the user types; the text is read when a button on the same message is pressed.
 * They render nothing themselves: Form and Actions read them.
 */
const textBox = (name, what, example) => defineBlockComponent({
    name,
    description: `${what} bound to a $variable, inside a Form (shown in the modal) or inside Actions (a text box on the message; the text is saved when the user presses a button in the same message, it fires no event of its own). Optional: a placeholder (up to 150 characters) and a maximum length (1 to 3000, default 3000). e.g. ${example}`,
    props: z.object({
        label: z.string(),
        value: reactive(z.string()),
        placeholder: z.string().nullable().optional(),
        maxLength: z.number().nullable().optional(),
    }),
    render: () => [],
});
export const TextInput = textBox("TextInput", "A single-line text field", 'Actions([TextInput("Reason", $reason, "Why?"), Button("Abandon", Action([@Set($done, "yes")]))])');
export const TextArea = textBox("TextArea", "A multi-line text field", 'Actions([TextArea("Reason for abandoning", $reason), Button("Abandon", ...)])');
/** Slack's limit on the text in a text box. */
const TEXT_MAX = 3000;
const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++)
        h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(36);
};
/**
 * The block_id of a message text box: stable for the same $variable and the same saved value, so Slack keeps
 * what the user typed when the card is redrawn with the same box, and different when the box now means another
 * variable or the bot set a new value (so old typed text does not come back). A press is applied only when
 * the block_id Slack sends matches the one the current render computes for that id. The action id is part of
 * it, so two boxes bound to the same variable still get different block_ids (Slack needs them unique).
 */
export const textBoxBlockId = (target, value, actionId) => {
    const t = target.startsWith("$") ? target : `$${target}`;
    return `tb_${fnv(t)}_${fnv(text(value))}_${fnv(actionId)}`;
};
/** The part of a text box block_id the kit compares: a redraw adds a `~r...` suffix that is dropped. */
export const textBoxBlockBase = (blockId) => blockId.split("~")[0];
/**
 * Replaces OpenUI's TextBox only to give its block a block_id (see textBoxBlockId), so a button press can tell
 * its text was typed into this box. Everything else is OpenUI's own.
 */
export const TextBox = defineBlockComponent({
    name: "TextBox",
    description: S.TextBox.description,
    props: S.TextBox.props,
    render: ({ props, node, ctx }) => {
        const out = S.TextBox.component({ props, node, ctx });
        const target = ctx.bindTarget(props.value);
        if (!target)
            return out;
        const current = ctx.state[target];
        return out.map((b) => (b.type === "input" ? { ...b, block_id: textBoxBlockId(target, current, String(b.element?.action_id ?? "")) } : b));
    },
});
/** A state entry (string or item) as an item. Undefined when it has no value. */
export function searchItem(v) {
    if (v == null || v === "")
        return undefined;
    if (typeof v === "object") {
        const o = v;
        if (o.value == null || o.value === "")
            return undefined;
        return { value: String(o.value), label: o.label == null || o.label === "" ? String(o.value) : String(o.label) };
    }
    return { value: String(v), label: String(v) };
}
export const SearchSelect = defineBlockComponent({
    name: "SearchSelect",
    description: 'A dropdown for long lists: the options are not listed here, Slack loads them as the user types. Only inside Actions. SearchSelect(name, $chosen, source, multi?). source is a short word the bot uses to know what to search, such as "people" or "projects". multi true allows several picks (default false). $chosen holds the picks as items {value, label}: an array when multi, one item (or null) when not. Start it empty: $chosen = [] or $chosen = null. e.g. Actions([SearchSelect("Assignee", $assignee, "people")]).',
    props: z.object({
        name: z.string(),
        values: reactive(z.any()),
        source: z.string(),
        multi: z.boolean().nullable().optional(),
    }),
    render: () => [],
});
/** Slack takes at most 75 characters in an option's text. */
const clipOption = (t) => clipTo(t, 75);
const plainText = (t) => ({ type: "plain_text", text: t });
/** One input block for a NumberInput or SearchSelect inside Actions. Registers the action. */
function messageInput(n, ctx) {
    const p = n.props ?? {};
    const id = ctx.idFor(n);
    const target = ctx.bindTarget(p.value ?? p.values);
    const current = target ? ctx.state[target] : undefined;
    if (n.typeName === "NumberInput") {
        if (target)
            ctx.registerAction(id, { kind: "input", target });
        return {
            type: "input",
            dispatch_action: true,
            label: plainText(text(p.label).slice(0, 2000) || "Number"),
            element: {
                type: "number_input",
                action_id: id,
                is_decimal_allowed: false,
                ...(current != null && current !== "" ? { initial_value: text(current) } : {}),
            },
        };
    }
    if (n.typeName === "TextInput" || n.typeName === "TextArea") {
        // Registered so the press is checked against the input rule; no dispatch_action, so typing sends nothing.
        if (target)
            ctx.registerAction(id, { kind: "input", target });
        const max = Number.isInteger(p.maxLength) && p.maxLength >= 1 ? Math.min(p.maxLength, TEXT_MAX) : TEXT_MAX;
        const placeholder = clipTo(text(p.placeholder).trim(), 150);
        return {
            type: "input",
            ...(target ? { block_id: textBoxBlockId(target, current, id) } : {}),
            optional: true,
            label: plainText(text(p.label).slice(0, 2000) || "Text"),
            element: {
                type: "plain_text_input",
                action_id: id,
                ...(n.typeName === "TextArea" ? { multiline: true } : {}),
                max_length: max,
                ...(placeholder ? { placeholder: plainText(placeholder) } : {}),
                ...(current != null && current !== "" ? { initial_value: text(current).slice(0, max) } : {}),
            },
        };
    }
    // SearchSelect
    if (target)
        ctx.registerAction(id, { kind: "input", target, source: text(p.source) });
    const multi = p.multi === true;
    const option = (i) => ({ text: plainText(clipOption(i.label)), value: i.value });
    const items = (Array.isArray(current) ? current : [current]).map(searchItem).filter((i) => !!i);
    const name = text(p.name);
    return {
        type: "input",
        dispatch_action: true,
        label: plainText(name.slice(0, 2000) || "Search"),
        element: {
            type: multi ? "multi_external_select" : "external_select",
            action_id: id,
            placeholder: plainText(name.slice(0, 150) || "Search"),
            min_query_length: 1,
            ...(multi ? (items.length ? { initial_options: items.map(option) } : {}) : items.length ? { initial_option: option(items[0]) } : {}),
        },
    };
}
/**
 * A single picker (UserSelect or Select) written in Actions, as its own input block with dispatch_action, so a pick
 * is saved at once, as it was in the row. Its name (OpenUI puts it in the placeholder) becomes the label above it.
 */
function pickerBlock(el) {
    const name = typeof el?.placeholder?.text === "string" && el.placeholder.text.trim() ? el.placeholder.text.trim().slice(0, 150) : "Choose one";
    return { type: "input", dispatch_action: true, label: { type: "plain_text", text: name }, element: el };
}
const stockActions = S.Actions;
const stockActionItems = stockActions.props.shape.items.element.options;
/**
 * Replaces OpenUI's Actions: the same row of controls, plus NumberInput, TextInput, TextArea and SearchSelect. Like
 * OpenUI's multi-selects, those and a single UserSelect or Select get their own full-width input block (with
 * dispatch_action), in the order written.
 */
export const Actions = defineBlockComponent({
    name: "Actions",
    description: `${stockActions.description} Also NumberInput(label, $var) for a whole number, TextInput(label, $var, placeholder?, maxLength?) or TextArea(...) for typed text (saved when a button in the row is pressed), and SearchSelect(name, $var, source, multi?) for a long list searched as the user types. A Form may sit in the row: its button opens the form. So may a Details: its button opens a read-only text modal.`,
    props: z.object({ items: z.array(z.union([...stockActionItems, NumberInput.ref, TextInput.ref, TextArea.ref, SearchSelect.ref, Form.ref, Details.ref])) }),
    render: ({ props, node, ctx }) => {
        const items = (props.items ?? []).slice(0, 25);
        // Blocks in the order written: consecutive buttons and pickers share one row, and an input block (text box,
        // number, search or multi-select) splits it, so an input written before the buttons shows above them.
        // A Form puts its open-form button in the row.
        const out = [];
        let row = [];
        const flush = () => {
            if (row.length)
                out.push({ type: "actions", elements: row });
            row = [];
        };
        const input = (b) => {
            flush();
            out.push(b);
        };
        for (const n of items) {
            if (isElement(n) && (n.typeName === "NumberInput" || n.typeName === "TextInput" || n.typeName === "TextArea" || n.typeName === "SearchSelect")) {
                const b = messageInput(n, ctx);
                if (b)
                    input(b);
            }
            else if (isElement(n) && (n.typeName === "Form" || n.typeName === "Details")) {
                for (const b of (n.typeName === "Form" ? Form : Details).component({ props: n.props ?? {}, node: n, ctx })) {
                    if (b.type === "actions")
                        row.push(...(b.elements ?? []));
                }
            }
            else {
                for (const b of stockActions.component({ props: { ...props, items: [n] }, node, ctx })) {
                    if (b.type === "actions") {
                        for (const el of (b.elements ?? []).map(cleanPicker)) {
                            // A single picker gets its own full-width input block, like the multi-selects: in an actions row
                            // Slack draws it only as wide as its text, which cuts off its placeholder and choice.
                            if (el?.type === "users_select" || el?.type === "static_select")
                                input(pickerBlock(el));
                            else
                                row.push(el);
                        }
                    }
                    else
                        input(b.type === "input" && b.element ? { ...b, element: cleanPicker(b.element) } : b);
                }
            }
        }
        flush();
        return out;
    },
});
const childRefs = [S.Header.ref, S.Section.ref, S.Fields.ref, Context.ref, S.Divider.ref, S.Image.ref, S.Markdown.ref, S.RichText.ref, Table.ref, Tags.ref, Actions.ref];
export const Container = defineBlockComponent({
    name: "Container",
    description: "A titled group of up to 10 blocks (more than 10 fails the render; text, tables, tags and an Actions row of buttons and inputs), optionally collapsible and collapsed at first, with an optional width: \"narrow\", \"standard\", \"wide\" or \"full\". Use for a draft with its own buttons, or for details people may want to hide: Container(\"Details\", [Section(...), Table(...)], true, true, \"full\").",
    props: z.object({
        title: z.string(),
        children: z.array(z.union(childRefs)),
        collapsible: z.boolean().nullable().optional(),
        collapsed: z.boolean().nullable().optional(),
        width: z.string().nullable().optional(),
    }),
    render: ({ props, ctx }) => {
        const children = walk(ctx, props.children ?? []);
        if (!children.length)
            return [];
        return [blocks.container(text(props.title), children, { collapsible: !!props.collapsible, collapsed: !!props.collapsed, width: optional(props.width) })];
    },
});
/** Every component the kit adds to OpenUI's Slack library. */
export const KIT_COMPONENTS = {
    add: [
        { component: Plan, slots: ["Root"] },
        { component: TaskCard, slots: ["Root"] },
        Source,
        { component: DataTable, slots: ["Root"] },
        { component: Card, slots: ["Root"] },
        { component: Carousel, slots: ["Root"] },
        { component: Container, slots: ["Root"] },
        { component: Layout, slots: ["Root"] },
        { component: Feedback, slots: ["Root"] },
        { component: Tags, slots: ["Root"] },
        Tag,
        Alert,
        Details,
        SearchSelect,
    ],
    override: [Table, Form, Context, Option, Radio, Checkboxes, NumberInput, TextInput, TextArea, TextBox, Actions, UserSelect, MultiUserSelect],
};
/** A change entry's component name: either a component, or { component, slots }. */
const nameOf = (entry) => (typeof entry?.component === "function" ? entry.name : (entry?.component?.name ?? entry?.name));
/**
 * The kit's components plus the host's. A host component (added or overriding)
 * with the same name as one of the kit's replaces it; a host `remove` drops it.
 */
export function withKitComponents(host = {}) {
    const hostNames = new Set([...(host.add ?? []), ...(host.override ?? [])].map(nameOf).concat(host.remove ?? []));
    const keep = (list = []) => list.filter((e) => !hostNames.has(nameOf(e)));
    return {
        add: [...keep(KIT_COMPONENTS.add), ...(host.add ?? [])],
        override: [...keep(KIT_COMPONENTS.override), ...(host.override ?? [])],
        // Names the kit added don't exist in OpenUI's library, so dropping them above is enough.
        remove: (host.remove ?? []).filter((n) => !(KIT_COMPONENTS.add ?? []).some((e) => nameOf(e) === n)),
    };
}
//# sourceMappingURL=components.js.map