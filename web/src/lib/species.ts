import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, keccak256, type Hex } from "viem";

/**
 * Arbres de Merkle des especes, au format StandardMerkleTree d'OpenZeppelin :
 * feuille = keccak256(keccak256(abi.encode(tokenId))), paires triees.
 * C'est EXACTEMENT ce que verifie TrocExchange (speciesLeaf + MerkleProof).
 */
export function speciesLeaf(tokenId: bigint): Hex {
  return keccak256(keccak256(encodeAbiParameters([{ type: "uint256" }], [tokenId])));
}

export type SpeciesTree = { root: Hex; size: number; proof: (tokenId: string) => Hex[] | null };

export function buildSpeciesTree(tokenIds: string[]): SpeciesTree {
  // Tri numerique + dedoublonnage : la racine ne depend que de l'ensemble des tokenIds.
  const ids = [...new Set(tokenIds)].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0));
  if (!ids.length) throw new Error("Empty species");
  const tree = StandardMerkleTree.of(ids.map((id) => [id]), ["uint256"]);
  const index = new Map<string, number>();
  for (const [i, v] of tree.entries()) index.set(String(v[0]), i);
  return {
    root: tree.root.toLowerCase() as Hex,
    size: ids.length,
    proof: (tokenId) => {
      const i = index.get(tokenId);
      return i === undefined ? null : (tree.getProof(i).map((p) => p.toLowerCase()) as Hex[]);
    },
  };
}
