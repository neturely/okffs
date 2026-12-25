import { z } from "zod";

// JSON Schema for a tool's `inputSchema` as advertised by tools/list.
//
// io: "input" describes what a caller sends, so params with a default stay
// optional. zod omits additionalProperties for plain objects in that mode, so
// it is set to false here: hosts then see that an unknown param is not
// accepted. Objects with an explicit catchall (.passthrough()) keep theirs.
export function toolInputJsonSchema(schema: z.ZodType) {
  return z.toJSONSchema(schema, {
    target: "draft-7",
    io: "input",
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema._zod.def.type === "object" && jsonSchema.additionalProperties === undefined) {
        jsonSchema.additionalProperties = false;
      }
    },
  });
}
