// `okffs tools` and `okffs call <tool> [json]` (#373): run one okffs tool from a
// shell. Claude cloud threads in a project don't start a repo's .mcp.json
// servers, so this is how okffs is used there. Same tools, schemas and gates as
// the MCP server.
import { readFileSync } from "node:fs";

export async function runTools(args: string[]): Promise<number> {
  const { tools } = await import("../tool_registry.js");
  const { toolInputJsonSchema } = await import("../tool_schema.js");
  if (!args[0]) {
    for (const t of tools) console.log(`${t.name} — ${t.description.split(/(?<=\.)\s/)[0]}`);
    console.log("\nokffs tools <name> shows a tool's full description and arguments.");
    return 0;
  }
  const tool = tools.find((t) => t.name === args[0]);
  if (!tool) return unknownTool(args[0]);
  console.log(`${tool.name}\n\n${tool.description}\n\nArguments (JSON Schema):\n${JSON.stringify(toolInputJsonSchema(tool.inputSchema), null, 2)}`);
  return 0;
}

export async function runCall(args: string[]): Promise<number> {
  const [name, json] = args;
  if (!name) {
    console.error("Usage: okffs call <tool> '<json arguments>'   (use - to read the JSON from stdin)");
    return 1;
  }
  const { tools } = await import("../tool_registry.js");
  const tool = tools.find((t) => t.name === name);
  if (!tool) return unknownTool(name);

  let raw: unknown;
  try {
    raw = JSON.parse(json === "-" ? readFileSync(0, "utf8") : json || "{}");
  } catch (err) {
    console.error(`The arguments for ${name} are not valid JSON: ${err instanceof Error ? err.message : err}`);
    return 1;
  }
  const input = tool.inputSchema.safeParse(raw);
  if (!input.success) {
    console.error(`Invalid arguments for ${name}:\n${input.error.issues.map((i) => `- ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n")}`);
    return 1;
  }

  const { canonicalizeRepo } = await import("../github.js");
  await canonicalizeRepo();
  const result = await tool.handler(input.data as never);
  console.log(result.content.map((c) => c.text).join("\n"));
  return "isError" in result && result.isError ? 1 : 0;
}

function unknownTool(name: string): number {
  console.error(`Unknown tool: ${name}. Run \`okffs tools\` for the list.`);
  return 1;
}
