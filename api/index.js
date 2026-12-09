// Vercel entry point: the same Express app as `npm run start:http`, as a serverless function.
// vercel.json rewrites every path here; the compiled code comes from `npm run build` (dist/).
import { creerApp } from "../dist/http.js";
import { databaseUrl } from "../dist/db/pool.js";
import { seederSiVide } from "../dist/seed/run.js";

const app = creerApp();
// SEED_IF_EMPTY=1: load the synthetic dataset on the first cold start against an empty database.
// Once per instance; the advisory lock in seederSiVide makes concurrent instances safe.
const ready = process.env.SEED_IF_EMPTY === "1" ? seederSiVide(databaseUrl()).catch((e) => { console.error("seed failed", e); }) : Promise.resolve();

export default async function handler(req, res) {
  await ready;
  return app(req, res);
}
