/**
 * Strict tool schemas.
 *
 * With `strict: true` on a tool, the model API guarantees that every
 * `tool_use.input` validates against the tool's `input_schema`, so a
 * malformed call never reaches runTool and never costs a round. Strict mode
 * accepts a subset of JSON Schema: every object needs
 * `additionalProperties: false` and a `required` list; `anyOf`, `enum` and
 * `const` are fine; numeric and string constraints (minimum, maxLength…)
 * are not, and `additionalProperties` may only ever be `false` — so a
 * free-form `{parameter: value}` map cannot be expressed. Those maps are
 * sent as a list of `{parameter, value}` pairs instead (PAIRS_SCHEMA) and
 * folded back into an object before the builder or a knob sees them
 * (`pairsToMap`).
 *
 * `strictTool` applies all of that to a tool definition written in the
 * natural, permissive style the rest of the Studio uses, so a schema can
 * keep saying `type: ["number", "string"]` or `additionalProperties:
 * {type: "string"}` in source and still go out strict.
 *
 * Strict mode is also rationed. The API compiles every strict schema in a
 * request into one grammar and refuses the whole request (a 400, before the
 * model runs) when the schemas together pass its limits (STRICT_LIMITS).
 * So the tools of a request go through `strictWithinLimits`, which gives
 * every tool the strict-form schema but sets `strict: true` only on the
 * tools that fit; the rest go out as ordinary tools, whose calls the
 * executors check themselves.
 */

export type JsonSchema = Record<string, unknown>;

/** A `{parameter: value}` map, as strict mode can carry it. */
export const PAIRS_SCHEMA: JsonSchema = {
  type: "array",
  description:
    "Parameter/value pairs, e.g. [{parameter: 'viewingDistanceDesiredCm', value: '40'}].",
  items: {
    type: "object",
    properties: {
      parameter: { type: "string", description: "Glossary parameter name." },
      value: { type: "string", description: "The cell's text." },
    },
    required: ["parameter", "value"],
    additionalProperties: false,
  },
};

/** Keys strict mode rejects; they are dropped (the executor still checks). */
const UNSUPPORTED_KEYS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
  "default",
]);

const isObject = (v: unknown): v is JsonSchema =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** A free-form map (`additionalProperties` that is a schema, not `false`). */
const isMapSchema = (s: JsonSchema): boolean =>
  s.type === "object" &&
  !("properties" in s) &&
  "additionalProperties" in s &&
  s.additionalProperties !== false;

/**
 * The strict-mode version of a schema: objects closed and with `required`,
 * `type` arrays as `anyOf`, maps as pairs, unsupported constraints removed.
 * Pure; the input is not touched. Idempotent.
 */
export function strictSchema(schema: unknown): JsonSchema {
  if (!isObject(schema)) return {};
  if (isMapSchema(schema)) {
    const { description } = schema;
    return typeof description === "string"
      ? {
          ...PAIRS_SCHEMA,
          description: `${description} ${PAIRS_SCHEMA.description}`,
        }
      : { ...PAIRS_SCHEMA };
  }

  const out: JsonSchema = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_KEYS.has(key)) continue;
    out[key] = value;
  }

  // `type: ["number", "string"]` → anyOf of single types.
  if (Array.isArray(out.type)) {
    const types = out.type as string[];
    delete out.type;
    out.anyOf = types.map((t) => ({ type: t }));
  }

  if (isObject(out.properties)) {
    const props: JsonSchema = {};
    for (const [name, sub] of Object.entries(out.properties))
      props[name] = strictSchema(sub);
    out.properties = props;
  }
  if (out.type === "object" || isObject(out.properties)) {
    out.additionalProperties = false;
    if (!Array.isArray(out.required)) out.required = [];
  }
  if (isObject(out.items)) out.items = strictSchema(out.items);
  for (const combinator of ["anyOf", "allOf", "oneOf"] as const) {
    const list = out[combinator];
    if (Array.isArray(list)) out[combinator] = list.map(strictSchema);
  }
  return out;
}

export interface ToolDefinition {
  name: string;
  description?: string;
  input_schema: unknown;
  strict?: boolean;
}

/** The tool with `strict: true` and a strict-mode `input_schema`. */
export const strictTool = <T extends ToolDefinition>(
  tool: T,
): T & { strict: true; input_schema: JsonSchema } => ({
  ...tool,
  strict: true,
  input_schema: strictSchema(tool.input_schema),
});

/**
 * The API's limits on strict schemas, summed over every strict tool in one
 * request (platform.claude.com → Structured outputs → Schema complexity
 * limits). Passing any of them is a 400 for the whole request.
 */
export const STRICT_LIMITS = {
  /** Tools with `strict: true`. */
  tools: 20,
  /** Properties not listed in their object's `required`. */
  optionalParameters: 24,
  /** Parameters whose schema is a union (`anyOf`, or a `type` array). */
  unionParameters: 16,
} as const;

export interface StrictCost {
  optionalParameters: number;
  unionParameters: number;
}

/**
 * What a schema spends of STRICT_LIMITS: its optional properties and its
 * unions, at any depth. Counted on the strict form, so a `type` array has
 * already become the `anyOf` the API will see.
 */
export function strictCost(schema: unknown): StrictCost {
  const cost: StrictCost = { optionalParameters: 0, unionParameters: 0 };
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isObject(node)) return;
    if (Array.isArray(node.anyOf) || Array.isArray(node.type))
      cost.unionParameters += 1;
    if (isObject(node.properties)) {
      const required = new Set(
        Array.isArray(node.required) ? (node.required as unknown[]) : [],
      );
      for (const name of Object.keys(node.properties))
        if (!required.has(name)) cost.optionalParameters += 1;
      Object.values(node.properties).forEach(walk);
    }
    walk(node.items);
    for (const combinator of ["anyOf", "allOf", "oneOf"] as const)
      walk(node[combinator]);
  };
  walk(strictSchema(schema));
  return cost;
}

/** A tool as a request carries it: strict-form schema, strict if it fit. */
export type LimitedTool<T extends ToolDefinition = ToolDefinition> = Omit<
  T,
  "strict" | "input_schema"
> & { input_schema: JsonSchema; strict?: true };

/**
 * The tools of one request, as many of them strict as the API allows.
 *
 * Every tool gets the strict-form `input_schema` (so the model sees one
 * shape — pairs for maps, closed objects — whether or not the API enforces
 * it). Going down the list, a tool is marked `strict: true` while it still
 * fits in what is left of STRICT_LIMITS; one that does not fit goes out
 * without the flag and the next is tried. The order is the caller's, and a
 * tool's flag depends only on the tools before it, so adding tools at the
 * end (a skill switched on) never changes the earlier ones — the request's
 * cached prefix stays byte-identical.
 *
 * Any `strict` already on a definition is ignored: the flag is decided here.
 */
export function strictWithinLimits<T extends ToolDefinition>(
  tools: readonly T[],
): LimitedTool<T>[] {
  let strictTools = 0;
  let optionalParameters = 0;
  let unionParameters = 0;
  return tools.map((tool): LimitedTool<T> => {
    // Everything but the schema (rewritten) and the flag (decided here).
    const copy: Partial<ToolDefinition> = { ...tool };
    delete copy.input_schema;
    delete copy.strict;
    const rest = copy as Omit<T, "strict" | "input_schema">;
    const input_schema = strictSchema(tool.input_schema);
    const cost = strictCost(input_schema);
    const fits =
      strictTools < STRICT_LIMITS.tools &&
      optionalParameters + cost.optionalParameters <=
        STRICT_LIMITS.optionalParameters &&
      unionParameters + cost.unionParameters <= STRICT_LIMITS.unionParameters;
    if (!fits) return { ...rest, input_schema };
    strictTools += 1;
    optionalParameters += cost.optionalParameters;
    unionParameters += cost.unionParameters;
    return { ...rest, input_schema, strict: true };
  });
}

/**
 * A `{parameter: value}` object from what the model sent: the strict
 * pairs list, or the map itself (older transcripts, tests). Anything
 * else — and empty names — is dropped. Undefined when there is nothing.
 */
export function pairsToMap(v: unknown): Record<string, string> | undefined {
  if (Array.isArray(v)) {
    const out: Record<string, string> = {};
    for (const item of v) {
      if (!isObject(item)) continue;
      const key = String(item.parameter ?? "").trim();
      if (key) out[key] = String(item.value ?? "");
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (isObject(v)) {
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v)) {
      const key = k.trim();
      if (key) out[key] = String(val ?? "");
    }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}
