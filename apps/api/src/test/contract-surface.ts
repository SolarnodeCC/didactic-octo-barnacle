import { z } from "zod";

/**
 * The surface of an OpenAPI document as sorted lines, one per field, so two versions of the API
 * can be compared (REQ-API-003 AC3). A response line reads `GET /path 200 $.Field: string`, a
 * request line `POST /path body $.Field: string`. ` optional` ends a field that may be absent.
 */
const RecordSchema = z.record(z.string(), z.unknown());
type Json = z.output<typeof RecordSchema>;

function record(value: unknown): Json {
  const parsed = RecordSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

function strings(value: unknown): string[] {
  const parsed = z.array(z.string()).safeParse(value);
  return parsed.success ? parsed.data : [];
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The lines of a schema below `at`; a request also lists each accepted enum value. */
function fields(schema: Json, at: string, optional: string, values: boolean): string[] {
  const variants = [...list(schema.oneOf), ...list(schema.anyOf), ...list(schema.allOf)];
  const lines = variants.flatMap((variant) => fields(record(variant), at, optional, values));
  if (typeof schema.$ref === "string") lines.push(`${at}: ${schema.$ref}${optional}`);
  const types = typeof schema.type === "string" ? [schema.type] : strings(schema.type);
  for (const type of types) lines.push(`${at}: ${type}${optional}`);
  if (values) {
    for (const value of list(schema.enum))
      lines.push(`${at} = ${JSON.stringify(value)}${optional}`);
  }
  const required = new Set(strings(schema.required));
  for (const [name, property] of Object.entries(record(schema.properties))) {
    lines.push(
      ...fields(record(property), `${at}.${name}`, required.has(name) ? "" : " optional", values),
    );
  }
  if (schema.items !== undefined)
    lines.push(...fields(record(schema.items), `${at}[]`, "", values));
  return lines;
}

function bodySchema(value: unknown): Json {
  const media = Object.values(record(record(value).content))[0];
  return record(record(media).schema);
}

export function contractSurface(document: unknown): string[] {
  const lines = new Set<string>();
  for (const [path, methods] of Object.entries(record(record(document).paths))) {
    for (const [method, value] of Object.entries(record(methods))) {
      const operation = record(value);
      const name = `${method.toUpperCase()} ${path}`;
      for (const [status, response] of Object.entries(record(operation.responses))) {
        lines.add(`${name} ${status}`);
        for (const line of fields(bodySchema(response), "$", "", false)) {
          lines.add(`${name} ${status} ${line}`);
        }
      }
      for (const parameter of list(operation.parameters).map(record)) {
        const optional = parameter.required === true ? "" : " optional";
        const at = `${String(parameter.in)} ${String(parameter.name)}`;
        for (const line of fields(record(parameter.schema), at, optional, true)) {
          lines.add(`${name} request ${line}`);
        }
      }
      for (const line of fields(bodySchema(operation.requestBody), "body $", "", true)) {
        lines.add(`${name} request ${line}`);
      }
    }
  }
  return [...lines].sort();
}

/**
 * What a client written for `before` can no longer rely on in `after`. New operations, new
 * response fields, and new optional request fields are not breaking.
 */
export function breakingChanges(before: readonly string[], after: readonly string[]): string[] {
  const now = new Set(after);
  const recorded = new Set(before);
  const operation = (line: string) => line.split(" ").slice(0, 2).join(" ");
  const operations = new Set(before.map(operation));
  const removed = before.filter((line) => {
    if (now.has(line)) return false;
    // An optional response field that is now always sent, or a required request field that may now
    // be left out, asks nothing new of the client.
    if (line.includes(" request ")) return !now.has(`${line} optional`);
    return !(line.endsWith(" optional") && now.has(line.slice(0, -" optional".length)));
  });
  const demanded = after.filter(
    (line) =>
      line.includes(" request ") &&
      !line.endsWith(" optional") &&
      !line.includes(" = ") &&
      operations.has(operation(line)) &&
      !recorded.has(line),
  );
  return [
    ...removed.map((line) => `removed or changed: ${line}`),
    ...demanded.map((line) => `newly required: ${line}`),
  ];
}
