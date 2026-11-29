import { createEngine } from "@openuidev/channels";
import type { Interaction, RenderResult } from "@openuidev/channels";
import { slackChannel } from "@openuidev/channels/slack";
import type { SlackBlock, SlackTools } from "@openuidev/channels/slack";
import { notificationText, OPENUI_DEFAULT_TEXT } from "../fallback.js";
import { decodePlainText, sanitize } from "../sanitize.js";
import type { SlackLibrary } from "./library.js";
import { tagButtons, untagRender } from "./control-ids.js";
import { CardPlacementError, checkLimits, placementChecker } from "./placement.js";

export type Render = RenderResult<SlackBlock[]>;
type State = Record<string, unknown>;

/** OpenUI's engine for a library, with every render cleaned (see sanitize) and given readable text. */
export type CardEngine = {
  renderState(source: string, state?: State): Promise<Render>;
  applyInteraction(source: string, state: State, interaction: Interaction): Promise<Render>;
  submitForm(source: string, state: State, formId: string, patch: State): Promise<Render>;
};

export function createCardEngine(
  library: SlackLibrary,
  opts: {
    tools?: SlackTools;
    quiet?: boolean;
    /** renderState throws CardPlacementError when a component sits where the library does not accept it, and every render throws CardLimitError when a container has more children than Slack takes. */
    strict?: boolean;
  } = {},
): CardEngine {
  const misplaced = opts.strict ? placementChecker(library) : undefined;
  const raw = createEngine({ ...slackChannel, library }, { toolProvider: opts.tools?.provider, quiet: opts.quiet });
  const clean = (r: Render): Render => {
    const output = sanitize(decodePlainText(r.output));
    if (opts.strict) checkLimits(output);
    // Notification text is mrkdwn: build it from the output before plain_text is decoded, so escapes stay.
    const fallbackText = () => notificationText(sanitize(r.output));
    // OpenUI only reads Header and Section for the text; cards of newer blocks would say "OpenUI message".
    const text = r.text && r.text !== OPENUI_DEFAULT_TEXT ? r.text : fallbackText();
    return { ...r, output, text };
  };
  // Buttons and Forms keep their statement name as id whichever branch of a ternary renders them (see control-ids.ts).
  const render = async (source: string, state: State | undefined) => {
    const tagged = tagButtons(source);
    const { result, ids, formIds } = untagRender(await raw.renderState(tagged.source, state), tagged);
    return { tagged, ids, formIds, result };
  };
  return {
    renderState: async (source, state) => {
      const issues = misplaced?.(source) ?? [];
      if (issues.length) throw new CardPlacementError(issues);
      return clean((await render(source, state)).result);
    },
    applyInteraction: async (source, state, interaction) => {
      const { tagged, ids } = await render(source, state);
      const actionId = interaction.actionId === undefined ? undefined : (ids[interaction.actionId] ?? interaction.actionId);
      const next = await raw.applyInteraction(tagged.source, state, { ...interaction, actionId });
      return clean(untagRender(next, tagged).result);
    },
    submitForm: async (source, state, formId, patch) => {
      // The public form id may be a statement name OpenUI lost in a ternary: find its inner id first.
      const { tagged, formIds } = await render(source, state);
      return clean(untagRender(await raw.submitForm(tagged.source, state, formIds[formId] ?? formId, patch), tagged).result);
    },
  };
}
