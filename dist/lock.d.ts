import type { Block } from "./sanitize.js";
import { type LockInfo } from "./types.js";
/** Slack date token, so each reader sees their own local time. */
export declare function dateToken(iso: string): string;
/** Action ids that stay live on a locked card: the open buttons of Details (read-only forms). */
export declare function readOnlyIds(forms: Record<string, unknown> | undefined): ReadonlySet<string>;
/** Blocks with every live control replaced by what was chosen. Link buttons and feedback stay. */
export declare function freeze(blocks: readonly Block[], keep?: ReadonlySet<string>): Block[];
/**
 * A card frozen after a submit-style click: buttons and inputs are replaced
 * with what was chosen, link buttons, feedback buttons and Details buttons stay (`keep`), and a footer
 * says who did it and when.
 */
export declare function lockedBlocks(blocks: readonly Block[], lock: LockInfo, opts?: {
    note?: string;
    closedNote?: string;
    keep?: ReadonlySet<string>;
}): Block[];
