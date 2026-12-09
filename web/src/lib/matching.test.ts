import { describe, expect, it } from "vitest";
import { assign } from "./matching";
import { wantsLabel, tokensLabel } from "./offer";

const c = (...ids: string[]) => ids.map((id) => ({ id }));

describe("assign (un dragon distinct par emplacement)", () => {
  it("aucun emplacement : affectation vide", () => expect(assign([])).toEqual([]));
  it("emplacement sans candidat : impossible", () => expect(assign([c("1"), c()])).toBeNull());
  it("deux emplacements, un seul dragon commun : impossible", () => expect(assign([c("5"), c("5")])).toBeNull());
  it("reaffecte quand le choix glouton bloque", () => {
    // Glouton : slot0 prendrait 1, puis slot1 (seulement 1) serait bloque. Le couplage reaffecte.
    expect(assign([c("1", "2"), c("1")])).toEqual(["2", "1"]);
  });
  it("trois emplacements identiques avec trois dragons", () => {
    const r = assign([c("1", "2", "3"), c("1", "2", "3"), c("1", "2", "3")])!;
    expect(new Set(r).size).toBe(3);
  });
});

describe("libelles", () => {
  it("tokensLabel", () => {
    expect(tokensLabel([])).toBe("nothing");
    expect(tokensLabel(["12", 40n])).toBe("#12 + #40");
  });
  it("wantsLabel regroupe les demandes identiques", () => {
    const acid = { kind: "traits", traits: { Species: "Acid" } } as const;
    expect(wantsLabel([{ kind: "token", tokenId: "137" }, acid, acid])).toBe("#137 + 2 x Species: Acid");
    expect(wantsLabel([{ kind: "traits", traits: {} }])).toBe("Any dragon");
  });
});
