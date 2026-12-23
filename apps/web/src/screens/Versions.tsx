import { useEffect, useState } from "react";
import type { RecipeBody, VersionSummary } from "@little-chef/shared";
import { api } from "../api";
import { putRecipe, useRecipe } from "../store";
import { back } from "../router";
import { Icon, Spinner, TopBar, toast, viewImages } from "../ui";

type V = VersionSummary & { body: RecipeBody };

/** What changed between two versions, in a few words. */
function diff(a: RecipeBody, b: RecipeBody): string[] {
  const out: string[] = [];
  if (a.title !== b.title) out.push("title");
  if (a.servings !== b.servings) out.push(`serves ${b.servings ?? "?"}`);
  const ai = a.ingredients.map((i) => `${i.quantity}${i.unit}${i.name}`).join("|");
  const bi = b.ingredients.map((i) => `${i.quantity}${i.unit}${i.name}`).join("|");
  if (ai !== bi) out.push("ingredients");
  if (JSON.stringify(a.steps) !== JSON.stringify(b.steps)) out.push("steps");
  return out;
}

export function Versions({ id }: { id: string }) {
  const r = useRecipe(id);
  const [versions, setVersions] = useState<V[] | null>(null);
  useEffect(() => {
    api.versions(id).then((v) => setVersions(v.versions), (e) => toast((e as Error).message));
  }, [id, r?.version.id]);

  const restore = async (v: V) => {
    try {
      await putRecipe(await api.restore(id, v.id));
      toast(`Restored v${v.number} as a new version`);
      back();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <>
      <TopBar title="Versions" />
      <p className="pad mut" style={{ margin: 0 }}>
        {r?.body.title}. The original source never changes.
      </p>
      {r && r.sourceImageIds.length > 0 && (
        <div className="pad" style={{ paddingBottom: 8 }}>
          <button className="btn o" onClick={() => viewImages(r.sourceImageIds)}>
            <Icon name="description" />
            View source
          </button>
        </div>
      )}
      {!versions ? (
        <Spinner />
      ) : (
        versions.map((v, i) => {
          const prev = versions[i + 1];
          const changes = prev ? diff(prev.body, v.body) : [];
          return (
            <div className="ver" key={v.id}>
              <div className="row">
                <b>v{v.number}</b>
                {v.id === r?.version.id && <span className="vpill">Current</span>}
                {v.createdFrom === "tweak" && <span className="sm mut">From Chef</span>}
                <span className="grow" />
                {v.id !== r?.version.id && (
                  <button className="btn x" onClick={() => restore(v)}>
                    <Icon name="restore" />
                    Restore
                  </button>
                )}
              </div>
              <div>{v.changelog}</div>
              <div className="sm mut">
                {new Date(v.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
                {changes.length ? ` · changed ${changes.join(", ")}` : ""}
              </div>
            </div>
          );
        })
      )}
    </>
  );
}
