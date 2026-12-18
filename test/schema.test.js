import { test } from "node:test";
import assert from "node:assert/strict";
import { validate } from "../src/index.js";

test("accepts valid values and permissive schemas", () => {
  assert.deepEqual(validate(true, 1), []);
  assert.deepEqual(validate(undefined, 1), []);
  assert.deepEqual(validate({ type: "object", properties: { n: { type: "integer" } } }, { n: 3 }), []);
  assert.deepEqual(validate(false, 1), ["arguments is not allowed"]);
});

test("checks types, including integer, null and unions", () => {
  assert.deepEqual(validate({ type: "integer" }, 1.5), ["arguments must be integer, got number"]);
  assert.deepEqual(validate({ type: "number" }, Number.NaN), ["arguments must be number, got number"]);
  assert.deepEqual(validate({ type: ["string", "null"] }, null), []);
  assert.deepEqual(validate({ type: "array" }, {}), ["arguments must be array, got object"]);
  assert.deepEqual(validate({ type: "object" }, []), ["arguments must be object, got array"]);
  assert.deepEqual(validate({ type: "boolean" }, null), ["arguments must be boolean, got null"]);
});

test("checks numeric and string bounds", () => {
  const n = { type: "number", minimum: 1, maximum: 5, exclusiveMinimum: 0, exclusiveMaximum: 6 };
  assert.deepEqual(validate(n, 0), ["arguments must be >= 1", "arguments must be > 0"]);
  assert.deepEqual(validate(n, 6), ["arguments must be <= 5", "arguments must be < 6"]);
  const s = { type: "string", minLength: 2, maxLength: 3, pattern: "^[a-z]+$" };
  assert.deepEqual(validate(s, "A"), ["arguments must have at least 2 characters", "arguments must match ^[a-z]+$"]);
  assert.deepEqual(validate(s, "abcd"), ["arguments must have at most 3 characters"]);
  assert.deepEqual(validate({ type: "string", maxLength: 1 }, "😀"), []);
});

test("checks arrays and their items", () => {
  const a = { type: "array", items: { type: "string" }, minItems: 1, maxItems: 2 };
  assert.deepEqual(validate(a, []), ["arguments must have at least 1 items"]);
  assert.deepEqual(validate(a, ["a", 2, "c"]), ["arguments must have at most 2 items", "arguments[1] must be string, got number"]);
});

test("checks required, unknown and additional properties", () => {
  const o = { type: "object", properties: { a: { type: "string" } }, required: ["a", "b"], additionalProperties: false };
  assert.deepEqual(validate(o, { a: "x", c: 1 }), ["arguments.b is required", "arguments.c is not an allowed property"]);
  const typed = { type: "object", additionalProperties: { type: "number" } };
  assert.deepEqual(validate(typed, { x: 1, y: "2" }), ["arguments.y must be number, got string"]);
});

test("checks enum, const, anyOf and oneOf", () => {
  assert.deepEqual(validate({ enum: ["a", { b: 1 }] }, { b: 1 }), []);
  assert.deepEqual(validate({ enum: ["a", "b"] }, "c"), ['arguments must be one of "a", "b"']);
  assert.deepEqual(validate({ const: [1, 2] }, [1, 2]), []);
  assert.deepEqual(validate({ const: { a: 1 } }, { a: 2 }), ["arguments must be {\"a\":1}"]);
  assert.deepEqual(validate({ const: [1] }, { 0: 1 }), ["arguments must be [1]"]);
  assert.deepEqual(validate({ anyOf: [{ type: "string" }, { type: "number" }] }, true), ["arguments matches none of the allowed shapes"]);
  assert.deepEqual(validate({ oneOf: [{ type: "number" }, { type: "integer" }] }, 2), ["arguments must match exactly one allowed shape (matched 2)"]);
  assert.deepEqual(validate({ oneOf: [{ type: "number" }, { type: "string" }] }, 2), []);
});
