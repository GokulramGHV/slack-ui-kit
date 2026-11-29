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
export type Tagged = {
    source: string;
    nonce: number;
    buttons: {
        name: string;
        label: string;
    }[];
};
/** The source with a tag in every `name = Button("...", ...` statement. Marker characters in the source are removed first. */
export declare function tagButtons(original: string, nonce?: number): Tagged;
/** Removes every tag from the render, and renames the action id of each tagged button to its statement name. */
export declare function untagRender<T extends {
    output: unknown;
    actionMap?: Record<string, any>;
    text?: string;
}>(result: T, tagged: Pick<Tagged, "nonce" | "buttons">): {
    result: T;
    ids: Record<string, string>;
};
