import Dexie, { type EntityTable } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import type { Recipe } from "@little-chef/shared";
import { api } from "./api";

/**
 * The phone keeps a full copy of the vault in IndexedDB so recipes, cook mode
 * and timers work with no signal. The server is always the source of truth: this
 * copy is a cache that rebuilds itself on every sync.
 */
class LocalDb extends Dexie {
  recipes!: EntityTable<Recipe, "id">;
  constructor() {
    super("little-chef");
    this.version(1).stores({ recipes: "id, updatedAt" });
  }
}
export const local = new LocalDb();

let syncing: Promise<void> | null = null;

export function syncRecipes(): Promise<void> {
  syncing ??= (async () => {
    try {
      const { recipes } = await api.recipes();
      await local.transaction("rw", local.recipes, async () => {
        const keep = new Set(recipes.map((r) => r.id));
        const gone = (await local.recipes.toCollection().primaryKeys()).filter((id) => !keep.has(id));
        await local.recipes.bulkDelete(gone);
        await local.recipes.bulkPut(recipes);
      });
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

/** Store a recipe the server just returned after a change. */
export async function putRecipe(r: Recipe) {
  await local.recipes.put(r);
  return r;
}

export async function removeRecipe(id: string) {
  await local.recipes.delete(id);
}

export function useRecipes(): Recipe[] | undefined {
  return useLiveQuery(() => local.recipes.toArray(), []);
}

export function useRecipe(id: string): Recipe | null | undefined {
  return useLiveQuery(async () => (await local.recipes.get(id)) ?? null, [id]);
}
