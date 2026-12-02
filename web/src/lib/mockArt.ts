/**
 * PROVISOIRE / TEST UNIQUEMENT : metadonnees et visuels generes pour la collection de test
 * (MockCollection), afin de pouvoir tester la galerie et les filtres d'attributs sans
 * la vraie collection. Desactive par defaut (ENABLE_MOCK_METADATA=true pour l'activer).
 */
const FONDS = [
  ["Midnight", "#1d2340"],
  ["Plum", "#3a2238"],
  ["Moss", "#21362f"],
  ["Slate", "#2b2f3a"],
  ["Brick", "#43261f"],
] as const;
const FORMES = ["Circle", "Diamond", "Hexagon", "Star", "Arch"] as const;
const METAUX = [
  ["Brass", "#c8a45e"],
  ["Copper", "#c07a52"],
  ["Silver", "#b9bfca"],
  ["Verdigris", "#6fa89c"],
] as const;
/** 16 especes FICTIVES de la collection de test (la vraie collection a ses propres especes). */
export const MOCK_SPECIES = [
  "Ember", "Frost", "Moss", "Storm", "Tide", "Dune", "Ash", "Bloom",
  "Shade", "Spark", "Stone", "Mist", "Thorn", "Gale", "Glow", "Rust",
] as const;
/** Espece d'un token de test : (id - 1) modulo 16, pour que chaque wallet de test ait plusieurs especes. */
export const mockSpecies = (id: number) => MOCK_SPECIES[(((id - 1) % 16) + 16) % 16];

const RARETES = ["Common", "Common", "Common", "Rare", "Rare", "Legendary"] as const;

function rng(seed: number) {
  let s = seed * 2654435761 % 2 ** 32;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 2 ** 32;
  };
}

export function mockTraits(id: number) {
  const r = rng(id + 7);
  const fond = FONDS[Math.floor(r() * FONDS.length)];
  const forme = FORMES[Math.floor(r() * FORMES.length)];
  const metal = METAUX[Math.floor(r() * METAUX.length)];
  const rarete = RARETES[Math.floor(r() * RARETES.length)];
  const anneaux = 1 + Math.floor(r() * 4);
  return { fond, forme, metal, rarete, anneaux, espece: mockSpecies(id) };
}

function shape(forme: string, c: string) {
  switch (forme) {
    case "Circle":
      return `<circle cx="200" cy="200" r="92" fill="${c}"/>`;
    case "Diamond":
      return `<path d="M200 96 L304 200 L200 304 L96 200 Z" fill="${c}"/>`;
    case "Hexagon":
      return `<path d="M200 100 L287 150 L287 250 L200 300 L113 250 L113 150 Z" fill="${c}"/>`;
    case "Star":
      return `<path d="M200 92 L226 172 L310 172 L242 222 L268 304 L200 254 L132 304 L158 222 L90 172 L174 172 Z" fill="${c}"/>`;
    default:
      return `<path d="M120 300 L120 190 A80 80 0 0 1 280 190 L280 300 Z" fill="${c}"/>`;
  }
}

export function mockSvg(id: number) {
  const t = mockTraits(id);
  const rings = Array.from({ length: t.anneaux }, (_, i) => `<circle cx="200" cy="200" r="${120 + i * 22}" fill="none" stroke="${t.metal[1]}" stroke-opacity="${0.5 - i * 0.1}" stroke-width="1.5"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="${t.fond[1]}"/>${rings}${shape(t.forme, t.metal[1])}<text x="24" y="376" font-family="sans-serif" font-size="22" fill="#ece7dc" fill-opacity="0.7">#${id} ${t.espece}</text></svg>`;
}

export function mockMetadata(id: number, origin: string) {
  const t = mockTraits(id);
  return {
    name: `Test token #${id}`,
    description: "TEST collection for Pocket Dragons Swap development. No value.",
    image: `${origin}/api/mock-image/${id}`,
    attributes: [
      { trait_type: "Species", value: t.espece },
      { trait_type: "Background", value: t.fond[0] },
      { trait_type: "Shape", value: t.forme },
      { trait_type: "Metal", value: t.metal[0] },
      { trait_type: "Rarity", value: t.rarete },
      { trait_type: "Rings", value: String(t.anneaux) },
    ],
  };
}
