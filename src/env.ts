// Loads .env from the project root whatever the working directory
// (Claude Desktop starts the server from its own folder), and quietly:
// over stdio, anything written to stdout corrupts the MCP protocol.
import { config } from "dotenv";
import { fileURLToPath } from "node:url";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
