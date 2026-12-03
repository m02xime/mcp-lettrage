// Prints the Claude Desktop config block for this checkout (absolute paths).
// Paste it into claude_desktop_config.json:
//   Windows: %APPDATA%\Claude\claude_desktop_config.json
//   macOS:   ~/Library/Application Support/Claude/claude_desktop_config.json
//   npm run desktop-config            (v2 only)
//   npm run desktop-config -- --both  (v1 and v2 side by side, to compare)
import { fileURLToPath } from "node:url";
import path from "node:path";

const serveur = path.join(fileURLToPath(new URL("..", import.meta.url)), "dist", "server.js");
const entree = (v: string) => ({ command: "node", args: [serveur, "--tools", v] });
const mcpServers = process.argv.includes("--both")
  ? { "lettrage-v1": entree("v1"), "lettrage-v2": entree("v2") }
  : { lettrage: entree("v2") };
console.log(JSON.stringify({ mcpServers }, null, 2));
