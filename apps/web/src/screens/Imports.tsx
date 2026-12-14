import { useEffect, useState } from "react";
import type { ImportJob } from "@little-chef/shared";
import { api } from "../api";
import { putRecipe } from "../store";
import { back, navigate } from "../router";
import { Icon, Spinner, Thumb, TopBar, toast, viewImages } from "../ui";
import { Editor } from "./Editor";

/** Poll while the server reads a recipe. */
function useImport(id: string) {
  const [job, setJob] = useState<ImportJob | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const j = await api.import(id);
        if (!alive) return;
        setJob(j);
        if (j.status === "queued" || j.status === "running") timer = setTimeout(tick, 2000);
      } catch (e) {
        if (alive) {
          setJob(null);
          toast((e as Error).message);
        }
      }
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id]);
  return [job, setJob] as const;
}

export function ImportScreen({ id }: { id: string }) {
  const [job, setJob] = useImport(id);

  if (job === undefined)
    return (
      <>
        <TopBar title="Review" />
        <Spinner />
      </>
    );
  if (job === null || job.status === "discarded")
    return (
      <>
        <TopBar title="Review" />
        <div className="empty">This import is gone.</div>
      </>
    );
  if (job.status === "saved" && job.recipeId) {
    navigate(`/r/${job.recipeId}`, { replace: true });
    return null;
  }

  const discard = async () => {
    await api.discardImport(job.id).catch(() => {});
    back();
  };

  if (job.status === "queued" || job.status === "running")
    return (
      <>
        <TopBar title="Reading recipe" />
        <Sources job={job} />
        <Spinner />
        <p className="mut" style={{ textAlign: "center", padding: "0 24px" }}>
          {job.kind === "screenshots" ? "Reading your screenshots. This takes about half a minute." : "Reading the page."} You can leave; it will wait for you under Recipes.
        </p>
      </>
    );

  if (job.status === "failed")
    return (
      <>
        <TopBar title="Couldn't read it" />
        <Sources job={job} />
        <div className="banner r">
          <Icon name="error" />
          <span>{job.error}</span>
        </div>
        <div className="pad row">
          <button className="btn o" onClick={discard}>
            Discard
          </button>
          <button className="btn f grow" onClick={async () => setJob(await api.retryImport(job.id))}>
            <Icon name="refresh" />
            Try again
          </button>
        </div>
      </>
    );

  const draft = job.draft!;
  return (
    <Editor
      title="Review"
      initial={draft.body}
      warnings={draft.warnings}
      header={
        <>
          {job.duplicateOf && (
            <button className="banner w" onClick={() => navigate(`/r/${job.duplicateOf}`)} style={{ width: "calc(100% - 32px)", textAlign: "left" }}>
              <Icon name="warning" />
              <span className="grow">Looks like you already saved this recipe.</span>
              <Icon name="open_in_new" />
            </button>
          )}
          <Sources job={job} />
          <p className="pad sm mut" style={{ margin: 0, paddingBottom: 4 }}>
            <Icon name="straighten" /> Converted to metric. {job.kind === "screenshots" ? "Screenshots stay attached as the source." : "Source link kept."}
          </p>
        </>
      }
      saveLabel="Save recipe"
      onDiscard={discard}
      onSave={async (body) => {
        const r = await putRecipe(await api.saveImport(job.id, { ...draft, body }));
        toast("Saved");
        navigate(`/r/${r.id}`, { replace: true });
      }}
    />
  );
}

function Sources({ job }: { job: ImportJob }) {
  const ids = job.kind === "screenshots" ? job.imageIds : job.draft?.sourceImageIds ?? [];
  return (
    <>
      {job.url && (
        <div className="pad" style={{ paddingBottom: 12 }}>
          <a className="card row" href={job.url} target="_blank" rel="noreferrer" style={{ padding: "10px 12px", textDecoration: "none", color: "inherit" }}>
            <Icon name="link" />
            <span className="sm grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {job.url.replace(/^https?:\/\/(www\.)?/, "")}
            </span>
            <Icon name="open_in_new" />
          </a>
        </div>
      )}
      {ids.length > 0 && (
        <div className="shots">
          {ids.map((id, i) => (
            <button key={id} className="shot" onClick={() => viewImages(ids)} aria-label={`View source image ${i + 1}`}>
              <Thumb id={id} className="th" />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** On the recipe list: imports being read or waiting for review. */
export function ImportsBanner() {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const { imports } = await api.imports();
        if (!alive) return;
        setJobs(imports);
        if (imports.some((j) => j.status === "queued" || j.status === "running")) timer = setTimeout(tick, 3000);
      } catch {
        /* offline: nothing to show */
      }
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  if (!jobs.length) return null;
  return (
    <div style={{ paddingBottom: 8 }}>
      {jobs.map((j) => (
        <button key={j.id} className="irow" onClick={() => navigate(`/imports/${j.id}`)}>
          <span className="th">
            <Thumb id={j.imageIds[0] ?? j.draft?.heroImageId ?? null} />
          </span>
          <span className="grow">
            <b>{j.draft?.body.title ?? (j.kind === "link" ? j.url?.replace(/^https?:\/\/(www\.)?/, "") : "Screenshots")}</b>
            <span className={`sm ${j.status === "failed" ? "" : "mut"}`} style={j.status === "failed" ? { color: "var(--rose)" } : undefined}>
              {j.status === "ready" ? "Ready to review" : j.status === "failed" ? "Couldn't read it" : "Reading…"}
            </span>
          </span>
          {j.status === "queued" || j.status === "running" ? <Spinner small /> : <Icon name={j.status === "failed" ? "error" : "check_circle"} />}
        </button>
      ))}
    </div>
  );
}
