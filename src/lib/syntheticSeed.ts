import type { GenealogyGraph } from "../types/graph";
import fixture from "./syntheticSeed.json";

// ponytail: Copy the checked synthetic fixture with the platform API.
export function buildSyntheticSeedGraph(): GenealogyGraph {
  return structuredClone(fixture as GenealogyGraph);
}
