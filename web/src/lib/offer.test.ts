import { describe, expect, it } from "vitest";
import { keccak256, toHex, encodeAbiParameters, encodePacked, concat, type Hex } from "viem";
import { hashOffer, offerFromJson, offerToJson, randomSalt, wantLabel, type Offer } from "./offer";
import { formatEth, parseEthInput } from "./format";
import { buildSpeciesTree, speciesLeaf } from "./species";

const sample: Offer = {
  collection: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  maker: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  taker: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  makerTokenIds: [1n, 2n],
  wantRoots: ["0x1111111111111111111111111111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222222222222222222222222222"],
  makerEth: 0n,
  takerEth: 50_000_000_000_000_000n,
  expiry: 1_900_000_000n,
  nonce: 0n,
  salt: 123456789n,
};

describe("offre EIP-712", () => {
  it("hashOffer correspond au calcul manuel du contrat (OFFER_TYPEHASH + abi.encode)", () => {
    const typehash = keccak256(
      toHex(
        "Offer(address collection,address maker,address taker,uint256[] makerTokenIds,bytes32[] wantRoots,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)",
      ),
    );
    const manual = keccak256(
      encodeAbiParameters(
        [
          { type: "bytes32" }, { type: "address" }, { type: "address" }, { type: "address" },
          { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "uint256" },
          { type: "uint256" }, { type: "uint256" }, { type: "uint256" },
        ],
        [
          typehash, sample.collection, sample.maker, sample.taker,
          keccak256(encodePacked(["uint256[]"], [sample.makerTokenIds])),
          keccak256(encodePacked(["bytes32[]"], [sample.wantRoots])),
          sample.makerEth, sample.takerEth, sample.expiry, sample.nonce, sample.salt,
        ],
      ),
    );
    expect(hashOffer(sample)).toBe(manual);
  });

  it("aller-retour JSON sans perte (bigint)", () => {
    expect(offerFromJson(offerToJson(sample))).toEqual(sample);
  });

  it("le moindre changement modifie l'identifiant (montant, dragon ajoute, emplacement retire)", () => {
    expect(hashOffer({ ...sample, takerEth: sample.takerEth + 1n })).not.toBe(hashOffer(sample));
    expect(hashOffer({ ...sample, makerTokenIds: [1n, 2n, 3n] })).not.toBe(hashOffer(sample));
    expect(hashOffer({ ...sample, wantRoots: [sample.wantRoots[0]] })).not.toBe(hashOffer(sample));
  });

  it("libelles des dragons demandes", () => {
    expect(wantLabel({ kind: "token", tokenId: "137" })).toBe("#137");
    expect(wantLabel({ kind: "traits", traits: { Species: "Acid", "Outfit Color": "Water" } })).toBe("Species: Acid, Outfit Color: Water");
    expect(wantLabel({ kind: "traits", traits: {} })).toBe("Any dragon");
  });

  it("sel aleatoire de 256 bits, unique", () => {
    const a = randomSalt();
    const b = randomSalt();
    expect(a).not.toBe(b);
    expect(a < 2n ** 256n).toBe(true);
  });
});

describe("format ETH", () => {
  it("accepte la virgule et le point", () => {
    expect(parseEthInput("0,05")).toBe(50_000_000_000_000_000n);
    expect(parseEthInput("0.05")).toBe(50_000_000_000_000_000n);
  });
  it("refuse les saisies invalides", () => {
    expect(parseEthInput("abc")).toBeNull();
    expect(parseEthInput("-1")).toBeNull();
    expect(parseEthInput("1.0000000000000000001")).toBeNull();
  });
  it("affiche en anglais (point decimal)", () => {
    expect(formatEth(1_000_000_000_000_000n)).toBe("0.001");
    expect(formatEth(2_000_000_000_000_000_000n)).toBe("2");
  });
  it("n'affiche jamais 0 pour un petit montant non nul", () => {
    expect(formatEth(1_000_000_000_000n)).toBe("0.000001"); // 1e-6 ETH
    expect(formatEth(1n)).toBe("0.000000000000000001");
  });
});

describe("arbres d'especes (Merkle)", () => {
  // Verification INDEPENDANTE, identique a MerkleProof.verify d'OpenZeppelin (paires triees).
  const verify = (proof: Hex[], root: Hex, leaf: Hex) =>
    proof.reduce((h, p) => keccak256(BigInt(h) < BigInt(p) ? concat([h, p]) : concat([p, h])), leaf) === root;

  it("feuille = keccak256(keccak256(abi.encode(tokenId))) comme TrocExchange.speciesLeaf", () => {
    expect(speciesLeaf(7n)).toBe(keccak256(keccak256(encodeAbiParameters([{ type: "uint256" }], [7n]))));
  });

  it("chaque membre a une preuve valide, un non-membre non", () => {
    const ids = ["6", "7", "11", "13", "42"];
    const t = buildSpeciesTree(ids);
    for (const id of ids) expect(verify(t.proof(id)!, t.root, speciesLeaf(BigInt(id)))).toBe(true);
    expect(t.proof("8")).toBeNull();
    expect(verify(t.proof("6")!, t.root, speciesLeaf(8n))).toBe(false);
  });

  it("racine deterministe, independante de l'ordre", () => {
    expect(buildSpeciesTree(["3", "1", "2"]).root).toBe(buildSpeciesTree(["1", "2", "3"]).root);
    expect(buildSpeciesTree(["1", "2"]).root).not.toBe(buildSpeciesTree(["1", "3"]).root);
  });

  it("espece d'un seul dragon : preuve vide, racine = feuille", () => {
    const t = buildSpeciesTree(["5"]);
    expect(t.root).toBe(speciesLeaf(5n));
    expect(t.proof("5")).toEqual([]);
  });
});

describe("numero affiche des dragons", () => {
  it("numero de jeton precede d'un diese (#137), jamais le rang de rarete", async () => {
    const { formatRank, dragonLabel } = await import("./format");
    expect(formatRank(1424)).toBe("#1\u202f424"); // fonction conservee, plus utilisee a l'affichage
    expect(dragonLabel("137", 1424)).toBe("#137");
    expect(dragonLabel("137", null)).toBe("#137");
    expect(dragonLabel(137n)).toBe("#137");
  });
});
