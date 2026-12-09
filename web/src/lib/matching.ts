/**
 * Affectation d'un dragon distinct par emplacement (couplage biparti, petites tailles : <= 10),
 * ou null si impossible. Sert a savoir si un wallet peut accepter et a proposer un choix par defaut.
 */
export function assign(candidates: { id: string }[][]): string[] | null {
  const n = candidates.length;
  const owner = new Map<string, number>(); // tokenId -> emplacement
  const tryAssign = (slot: number, seen: Set<string>): boolean => {
    for (const c of candidates[slot]) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const cur = owner.get(c.id);
      if (cur === undefined || tryAssign(cur, seen)) {
        owner.set(c.id, slot);
        return true;
      }
    }
    return false;
  };
  for (let i = 0; i < n; i++) if (!tryAssign(i, new Set())) return null;
  const out: string[] = new Array(n);
  for (const [id, slot] of owner) out[slot] = id;
  return out;
}

