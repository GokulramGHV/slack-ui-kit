import type { ComponentChanges } from "./openui/library.js";
export declare const Source: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const TaskCard: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Plan: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/** Replaces OpenUI's Table: same output for text cells, plus number cells and alignment. */
export declare const Table: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const DataTable: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Card: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Carousel: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Tag: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Tags: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Layout: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Feedback: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Alert: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const UserSelect: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const MultiUserSelect: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/** A notice inside a form: shown before the field at index `before` (or at the end). */
export type FormNotice = {
    before: number;
    text: string;
    level?: string;
};
/**
 * Replaces OpenUI's Form: the same, plus Alert among the fields and a list of optional fields.
 * Alerts are saved on the form spec as `notices`, optional field names (without `$`) as `optional`.
 */
export declare const Form: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/**
 * A button that opens a read-only modal: Details(label, title, body). Saved as a form-like spec with a `readOnly`
 * flag, the evaluated title and the body, so it opens through the same path as a Form (decide, then views.open).
 * It has no fields and no submit; pressing it sends nothing to the bot and never locks or changes the card.
 */
export declare const Details: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/**
 * Replaces OpenUI's Context: the same small muted line, plus an optional icon before the text.
 * Context(text, imageUrl, imageAlt): the icon shows only for a non-empty https URL. A list of Image (OpenUI's
 * own second argument) still works.
 */
export declare const Context: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Option: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Radio: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Checkboxes: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/**
 * Replaces OpenUI's NumberInput only to say it also works in Actions. The props are OpenUI's own, so
 * the $variable binding is kept. It renders nothing itself: Form and Actions read it.
 */
export declare const NumberInput: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const TextInput: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const TextArea: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/**
 * The block_id of a message text box: stable for the same $variable and the same saved value, so Slack keeps
 * what the user typed when the card is redrawn with the same box, and different when the box now means another
 * variable or the bot set a new value (so old typed text does not come back). A press is applied only when
 * the block_id Slack sends matches the one the current render computes for that id. The action id is part of
 * it, so two boxes bound to the same variable still get different block_ids (Slack needs them unique).
 */
export declare const textBoxBlockId: (target: string, value: unknown, actionId: string) => string;
/** The part of a text box block_id the kit compares: a redraw adds a `~r...` suffix that is dropped. */
export declare const textBoxBlockBase: (blockId: string) => string;
/**
 * Replaces OpenUI's TextBox only to give its block a block_id (see textBoxBlockId), so a button press can tell
 * its text was typed into this box. Everything else is OpenUI's own.
 */
export declare const TextBox: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/** What a SearchSelect's state holds: items with a value and the label to show. Plain strings are accepted too. */
export type SearchItem = {
    value: string;
    label: string;
};
/** A state entry (string or item) as an item. Undefined when it has no value. */
export declare function searchItem(v: unknown): SearchItem | undefined;
export declare const SearchSelect: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/**
 * Replaces OpenUI's Actions: the same row of controls, plus NumberInput, TextInput, TextArea and SearchSelect. Like
 * OpenUI's multi-selects, those and a single UserSelect or Select get their own full-width input block (with
 * dispatch_action), in the order written.
 */
export declare const Actions: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
export declare const Container: import("@openuidev/lang-core").DefinedComponent<any, import("@openuidev/channels").RenderFn>;
/** Every component the kit adds to OpenUI's Slack library. */
export declare const KIT_COMPONENTS: ComponentChanges;
/**
 * The kit's components plus the host's. A host component (added or overriding)
 * with the same name as one of the kit's replaces it; a host `remove` drops it.
 */
export declare function withKitComponents(host?: ComponentChanges): ComponentChanges;
