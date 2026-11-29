import { createEngine } from "@openuidev/channels";
import { slackChannel } from "@openuidev/channels/slack";
import { notificationText, OPENUI_DEFAULT_TEXT } from "../fallback.js";
import { decodePlainText, sanitize } from "../sanitize.js";
import { tagButtons, untagRender } from "./control-ids.js";
import { CardPlacementError, checkLimits, placementChecker } from "./placement.js";
export function createCardEngine(library, opts = {}) {
    const misplaced = opts.strict ? placementChecker(library) : undefined;
    const raw = createEngine({ ...slackChannel, library }, { toolProvider: opts.tools?.provider, quiet: opts.quiet });
    const clean = (r) => {
        const output = sanitize(decodePlainText(r.output));
        if (opts.strict)
            checkLimits(output);
        // Notification text is mrkdwn: build it from the output before plain_text is decoded, so escapes stay.
        const fallbackText = () => notificationText(sanitize(r.output));
        // OpenUI only reads Header and Section for the text; cards of newer blocks would say "OpenUI message".
        const text = r.text && r.text !== OPENUI_DEFAULT_TEXT ? r.text : fallbackText();
        return { ...r, output, text };
    };
    // Buttons keep their statement name as action id whichever branch of a ternary renders them (see control-ids.ts).
    const render = async (source, state) => {
        const tagged = tagButtons(source);
        const { result, ids } = untagRender(await raw.renderState(tagged.source, state), tagged);
        return { tagged, ids, result };
    };
    return {
        renderState: async (source, state) => {
            const issues = misplaced?.(source) ?? [];
            if (issues.length)
                throw new CardPlacementError(issues);
            return clean((await render(source, state)).result);
        },
        applyInteraction: async (source, state, interaction) => {
            const { tagged, ids } = await render(source, state);
            const actionId = interaction.actionId === undefined ? undefined : (ids[interaction.actionId] ?? interaction.actionId);
            const next = await raw.applyInteraction(tagged.source, state, { ...interaction, actionId });
            return clean(untagRender(next, tagged).result);
        },
        submitForm: async (source, state, formId, patch) => {
            const tagged = tagButtons(source);
            return clean(untagRender(await raw.submitForm(tagged.source, state, formId, patch), tagged).result);
        },
    };
}
//# sourceMappingURL=engine.js.map