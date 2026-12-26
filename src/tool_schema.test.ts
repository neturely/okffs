import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { toolInputJsonSchema } from "./tool_schema.js";

test("plain objects reject unknown params, at every depth", () => {
  const s = toolInputJsonSchema(z.object({ tasks: z.array(z.object({ title: z.string() })) })) as any;
  assert.equal(s.type, "object");
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.tasks.items.additionalProperties, false);
});

test("passthrough objects still allow unknown params", () => {
  const s = toolInputJsonSchema(z.object({ a: z.string() }).passthrough()) as any;
  assert.notEqual(s.additionalProperties, false);
});

test("params with a default are optional; descriptions and required survive", () => {
  const s = toolInputJsonSchema(
    z.object({ id: z.number().describe("the id"), confirmed: z.boolean().default(false) })
  ) as any;
  assert.deepEqual(s.required, ["id"]);
  assert.equal(s.properties.id.description, "the id");
  assert.equal(s.properties.confirmed.default, false);
});

test("string records keep their value type", () => {
  const s = toolInputJsonSchema(z.object({ set: z.record(z.string(), z.string()) })) as any;
  assert.deepEqual(s.properties.set.additionalProperties, { type: "string" });
});
