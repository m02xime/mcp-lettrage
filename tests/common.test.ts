import { describe, expect, it } from "vitest";
import { analyserLibelle, combinaisons, referenceProche } from "../src/tools/common.js";

describe("analyserLibelle", () => {
  it.each([
    ["VIR SEPA DUPONT SARL REF F2026-0418", [418], "DUPONT SARL"],
    ["VIR SEPA RECU /FRM SAS MERCIER PEINTURE /INV/2026-0523", [523], "SAS MERCIER PEINTURE"],
    ["VIREMENT DE SAS PAYSAGES CHARPE FA20260436", [436], "SAS PAYSAGES CHARPE"],
    ["VIR INST GF SERVICES N FACT 0512", [512], "GF SERVICES"],
    ["VIR RECU VASSEUR & FILS ACOMPTE F478", [478], "VASSEUR & FILS"],
    ["VIR SEPA LECLERC HOLDING FACT 502", [502], "LECLERC HOLDING"],
    ["VIR SEPA MARTIN & FILS F550 F507 F470", [550, 507, 470], "MARTIN & FILS"],
    ["VIR SEPA TRAITEUR HUBERT GUERIN SARL /REF/F2026-0132", [132], "TRAITEUR HUBERT GUERIN SARL"],
    ["VIREMENT DE ROCHE OPTIQUE REGLEMENT RELEVE SEPT", [], "ROCHE OPTIQUE"],
    ["VIR SEPA RECU /FRM SARL FAURE MENUISERIE FACT 402 MOINS AVOIR", [402], "SARL FAURE MENUISERIE"],
  ])("%s", (lib, refs, payeur) => {
    const a = analyserLibelle(lib);
    expect(a.references).toEqual(refs);
    expect(a.payeur).toBe(payeur);
    expect(a.canal).toBe("virement");
  });

  it("recognises cheque deposits with no payer", () => {
    expect(analyserLibelle("REMISE CHQ N 3325011")).toMatchObject({ canal: "cheque", payeur: "", references: [] });
  });
});

describe("referenceProche", () => {
  it("accepts one swap of adjacent digits or one wrong digit", () => {
    expect(referenceProche(461, 416)).toBe(true);
    expect(referenceProche(418, 419)).toBe(true);
    expect(referenceProche(418, 418)).toBe(false);
    expect(referenceProche(418, 481)).toBe(true); // 0418 / 0481: last two digits swapped
    expect(referenceProche(418, 841)).toBe(false);
    expect(referenceProche(1234, 4321)).toBe(false);
  });
});

describe("combinaisons", () => {
  it("finds the subsets summing to the target", () => {
    const r = combinaisons([100, 250, 400, 650, 50], (x) => x, 700, 3);
    const tri = r.map((c) => [...c].sort((a, b) => a - b).join("+")).sort();
    expect(tri).toEqual(["50+250+400", "50+650"]);
  });
  it("ignores single items (size >= 2)", () => {
    expect(combinaisons([700, 1], (x) => x, 700)).toEqual([]);
  });
});
