import { describe, expect, it } from "vitest";
import { keccak256, toHex, encodeAbiParameters, encodePacked } from "viem";
import { hashOffer, offerFromJson, offerToJson, randomSalt, type Offer } from "./offer";
import { formatEth, parseEthInput } from "./format";

const sample: Offer = {
  collection: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  maker: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  taker: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  makerTokenIds: [1n, 2n],
  takerTokenIds: [7n],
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
        "Offer(address collection,address maker,address taker,uint256[] makerTokenIds,uint256[] takerTokenIds,uint256 makerEth,uint256 takerEth,uint256 expiry,uint256 nonce,uint256 salt)",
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
          keccak256(encodePacked(["uint256[]"], [sample.takerTokenIds])),
          sample.makerEth, sample.takerEth, sample.expiry, sample.nonce, sample.salt,
        ],
      ),
    );
    expect(hashOffer(sample)).toBe(manual);
  });

  it("aller-retour JSON sans perte (bigint)", () => {
    expect(offerFromJson(offerToJson(sample))).toEqual(sample);
  });

  it("le moindre changement modifie l'identifiant", () => {
    expect(hashOffer({ ...sample, takerEth: sample.takerEth + 1n })).not.toBe(hashOffer(sample));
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
