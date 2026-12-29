import type { OpenAPIV3 } from "openapi-types";

type Schema = OpenAPIV3.SchemaObject & { const?: unknown; examples?: unknown[] };

const strings: Record<string, string> = {
  email: "reader@example.com",
  uuid: "123e4567-e89b-42d3-a456-426614174000",
  date: "2026-01-01",
  "date-time": "2026-01-01T12:00:00Z",
  uri: "https://example.com/",
  url: "https://example.com/",
  hostname: "example.com",
  ipv4: "192.0.2.1",
  ipv6: "2001:db8::1",
  byte: "SGVsbG8=",
  binary: "",
};

// SwaggerParser resolves references to shared objects, including back edges.
// Keep repeated siblings, but stop at ancestors and bound branching schemas.
export function exampleFromSchema(schema?: Schema | OpenAPIV3.ReferenceObject): unknown {
  let remaining = 1000;
  let repetitions = 1000;
  const parents = new Set<Schema>();
  function visit(s?: Schema | OpenAPIV3.ReferenceObject): unknown {
    if (!s || typeof s !== "object" || "$ref" in s || parents.has(s) || parents.size >= 8 || remaining <= 0)
      return undefined;
    remaining--;
    for (const value of [s.example, s.examples?.[0], s.const, s.default, s.enum?.[0]]) {
      if (value !== undefined) return value;
    }
    parents.add(s);
    try {
      const parts = (s.allOf ?? []).map(visit);
      const choices = s.oneOf ?? s.anyOf;
      if (choices) {
        for (const choice of choices) {
          const value = visit(choice);
          if (value !== undefined) {
            parts.push(value);
            break;
          }
        }
      }
      if (
        s.properties ||
        s.type === "object" ||
        parts.some((p) => p && typeof p === "object" && !Array.isArray(p))
      ) {
        const properties = Object.entries(s.properties ?? {}).filter(
          ([, prop]) => !(prop as Schema).readOnly
        );
        const fields = properties
          .map(([name, prop], index) => {
            // Reserve a share for later siblings before expanding a linked schema.
            const reserved = remaining - Math.ceil(remaining / (properties.length - index));
            remaining -= reserved;
            const value = visit(prop);
            remaining += reserved;
            return [name, value] as const;
          })
          .filter(([, value]) => value !== undefined);
        return Object.fromEntries([
          ...parts.flatMap((part) => (part && typeof part === "object" ? Object.entries(part) : [])),
          ...fields,
        ]);
      }
      if (parts.length) return parts.find((v) => v !== undefined);
      const type = Array.isArray(s.type) ? s.type.find((t) => t !== "null") : s.type;
      switch (type) {
        case "array": {
          const value = visit((s as OpenAPIV3.ArraySchemaObject).items);
          if (value === undefined || s.maxItems === 0) return [];
          // Bound the product of nested minItems, not just each array.
          const count = Math.min(repetitions, Math.max(1, s.minItems ?? 1));
          repetitions = Math.floor(repetitions / count);
          return Array(count).fill(value);
        }
        case "boolean":
          return true;
        case "number":
        case "integer": {
          const min =
            typeof s.exclusiveMinimum === "number"
              ? s.exclusiveMinimum + 1
              : (s.minimum ?? Math.min(1, s.maximum ?? 1)) + (s.exclusiveMinimum ? 1 : 0);
          if (type === "number" && !s.multipleOf) return min;
          const step = s.multipleOf ?? 1;
          return Math.ceil(min / step) * step;
        }
        default:
          return (strings[s.format ?? ""] ?? "string")
            .padEnd(Math.min(4096, s.minLength ?? 0), "x")
            .slice(0, s.maxLength);
      }
    } finally {
      parents.delete(s);
    }
  }
  return visit(schema);
}

export function mediaExample(media: OpenAPIV3.MediaTypeObject) {
  if (media.example !== undefined) return media.example;
  for (const example of Object.values(media.examples ?? {})) {
    if ("value" in example) return example.value;
  }
  return exampleFromSchema(media.schema);
}

// The manifest is serialized into a JS module. Never pass cycles to JSON.stringify.
export function displaySchema(schema: unknown): unknown {
  const parents = new Set<object>();
  let remaining = 1000;
  function copy(value: unknown): unknown {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value) && value.every((item) => item === null || typeof item !== "object")) return value;
    if (parents.has(value) || parents.size >= 8 || remaining <= 0) {
      const type = "type" in value ? value.type : undefined;
      if (Array.isArray(type) && type.every((item) => typeof item === "string")) return { type };
      // Repeating object markers across every branch can dwarf the schema itself.
      return typeof type === "string" && (type !== "object" || remaining > 0) ? { type } : {};
    }
    remaining--;
    parents.add(value);
    let linked = Object.values(value).filter((child) => child && typeof child === "object").length;
    const share = (child: unknown) =>
      child && typeof child === "object" ? copyChild(child, linked--) : child;
    const result = Array.isArray(value)
      ? value.map(share)
      : Object.fromEntries(Object.entries(value).map(([key, child]) => [key, share(child)]));
    parents.delete(value);
    return result;
  }
  function copyChild(child: unknown, siblings: number) {
    const reserved = remaining - Math.ceil(remaining / siblings);
    remaining -= reserved;
    const result = copy(child);
    remaining += reserved;
    return result;
  }
  return copy(schema);
}
