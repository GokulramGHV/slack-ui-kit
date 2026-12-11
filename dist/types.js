/** A Details spec: a form-like spec that opens a read-only modal with `body` and has no fields or submit. */
export const isReadOnlySpec = (spec) => !!spec && typeof spec === "object" && spec.readOnly === true;
//# sourceMappingURL=types.js.map