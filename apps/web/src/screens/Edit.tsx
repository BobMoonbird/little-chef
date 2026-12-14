import { useState } from "react";
import type { RecipeBody } from "@little-chef/shared";
import { api } from "../api";
import { putRecipe, useRecipe } from "../store";
import { back } from "../router";
import { Spinner, closeSheet, openSheet, toast } from "../ui";
import { Editor } from "./Editor";

/** Editing makes a new version with a one-line changelog; the old one stays. */
export function EditScreen({ id }: { id: string }) {
  const r = useRecipe(id);
  if (!r) return <Spinner />;
  return (
    <Editor
      title={`Edit v${r.version.number}`}
      initial={r.body}
      warnings={[]}
      saveLabel={`Save as v${r.version.number + 1}`}
      onSave={(body) =>
        new Promise<void>((resolve, reject) => {
          openSheet(
            <Changelog
              onCancel={() => {
                closeSheet();
                reject(new Error("Not saved"));
              }}
              onSave={async (line) => {
                try {
                  await putRecipe(await api.saveVersion(id, body as RecipeBody, line));
                  closeSheet();
                  toast(`Saved as v${r.version.number + 1}`);
                  back(`/r/${id}`);
                  resolve();
                } catch (e) {
                  closeSheet();
                  reject(e as Error);
                }
              }}
            />,
          );
        })
      }
    />
  );
}

function Changelog({ onSave, onCancel }: { onSave: (line: string) => void; onCancel: () => void }) {
  const [line, setLine] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (line.trim()) onSave(line.trim());
      }}
    >
      <h3>What changed?</h3>
      <input className="input" value={line} onChange={(e) => setLine(e.target.value)} placeholder="e.g. Less pancetta, longer simmer" autoFocus />
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
        <button type="button" className="btn x" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn f" disabled={!line.trim()}>
          Save version
        </button>
      </div>
    </form>
  );
}
