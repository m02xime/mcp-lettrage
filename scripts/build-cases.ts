// Regenerates evals/cases.jsonl from the default seed.
//   npm run evals:cases
import { writeFile } from "node:fs/promises";
import { construireCas, serialiser } from "../evals/cases.js";

const cas = construireCas();
await writeFile(new URL("../evals/cases.jsonl", import.meta.url), serialiser(cas));
const par = (k: "niveau" | "categorie") =>
  Object.entries(cas.reduce<Record<string, number>>((a, c) => ((a[c[k]] = (a[c[k]] ?? 0) + 1), a), {}))
    .map(([x, n]) => `${x} ${n}`).join(", ");
console.log(`${cas.length} cas écrits dans evals/cases.jsonl\n  niveaux : ${par("niveau")}\n  catégories : ${par("categorie")}`);
