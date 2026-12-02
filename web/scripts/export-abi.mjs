// Copie les ABI compilees par Foundry (contracts/out) vers src/lib/abi.
// Usage : npm run abi   (apres `forge build` dans /contracts)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "..", "contracts", "out");
const dest = join(here, "..", "src", "lib", "abi");
mkdirSync(dest, { recursive: true });

for (const [name, file] of [
  ["TrocExchange", "TrocExchange.sol"],
  ["MockCollection", "MockCollection.sol"],
]) {
  const { abi } = JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));
  const varName = name[0].toLowerCase() + name.slice(1) + "Abi";
  writeFileSync(
    join(dest, `${name}.ts`),
    `// Genere depuis contracts/out (npm run abi). Ne pas modifier a la main.\nexport const ${varName} = ${JSON.stringify(abi, null, 2)} as const;\n`,
  );
  console.log(`ABI ${name} exportee`);
}
