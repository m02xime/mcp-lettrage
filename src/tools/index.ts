import type { ToolDef } from "./common.js";
import { outilsV1 } from "./v1.js";
import { outilsV2 } from "./v2.js";

export type VersionOutils = "v1" | "v2";
export const toolsets: Record<VersionOutils, ToolDef[]> = { v1: outilsV1, v2: outilsV2 };

/** Runs a tool and turns any error into a structured result the model can read. */
export async function executerOutil(tool: ToolDef, args: unknown): Promise<{ ok: boolean; result: unknown }> {
  const parsed = tool.schema.safeParse(args ?? {});
  if (!parsed.success) return { ok: false, result: { erreur: "Arguments invalides", details: parsed.error.issues } };
  try {
    return { ok: true, result: await tool.handler(parsed.data) };
  } catch (e) {
    return { ok: false, result: { erreur: e instanceof Error ? e.message : String(e) } };
  }
}
