import { useEffect, useRef, useState } from "react";
import { emptyBody } from "@little-chef/shared";
import { api } from "../api";
import { back, navigate } from "../router";
import { Icon, TopBar, closeSheet, toast } from "../ui";
import { Editor } from "./Editor";
import { putRecipe } from "../store";

/** Files picked in the Add sheet, handed to the screenshots screen. */
let picked: File[] = [];

export function AddSheet() {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <h3>Add a recipe</h3>
      <button className="opt" onClick={() => input.current?.click()}>
        <span className="ic">
          <Icon name="add_photo_alternate" />
        </span>
        <span>
          <b>Screenshots</b>
          <small>One recipe, up to 6 images</small>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          picked = [...(e.target.files ?? [])].slice(0, 6);
          e.target.value = "";
          if (!picked.length) return;
          closeSheet();
          navigate("/add/shots");
        }}
      />
      <button
        className="opt"
        onClick={() => {
          closeSheet();
          navigate("/add/link");
        }}
      >
        <span className="ic">
          <Icon name="link" />
        </span>
        <span>
          <b>Link</b>
          <small>A recipe page on the web</small>
        </span>
      </button>
      <button
        className="opt"
        onClick={() => {
          closeSheet();
          navigate("/add/manual");
        }}
      >
        <span className="ic">
          <Icon name="edit" />
        </span>
        <span>
          <b>Type it in</b>
          <small>From a book or your head</small>
        </span>
      </button>
    </>
  );
}

export function ScreenshotsScreen() {
  const [files, setFiles] = useState<File[]>(picked);
  const [busy, setBusy] = useState(false);
  const more = useRef<HTMLInputElement>(null);
  const urls = useUrls(files);

  useEffect(() => {
    if (!picked.length) navigate("/", { replace: true });
  }, []);

  const move = (i: number) => setFiles((f) => (i === 0 ? f : [...f.slice(0, i - 1), f[i]!, f[i - 1]!, ...f.slice(i + 1)]));

  const submit = async () => {
    setBusy(true);
    try {
      const job = await api.importScreenshots(files);
      picked = [];
      navigate(`/imports/${job.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title="Screenshots" />
      <div className="shots">
        {files.map((f, i) => (
          <div className="shot" key={`${f.name}-${f.size}-${i}`}>
            <img src={urls[i]} alt={`Screenshot ${i + 1}`} onClick={() => move(i)} />
            <span className="n">{i + 1}</span>
            <button className="x" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove screenshot ${i + 1}`}>
              <Icon name="close" />
            </button>
          </div>
        ))}
        {files.length < 6 && (
          <button className="shot ph" onClick={() => more.current?.click()} aria-label="Add more screenshots">
            <Icon name="add" />
          </button>
        )}
      </div>
      <input
        ref={more}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          setFiles([...files, ...(e.target.files ?? [])].slice(0, 6));
          e.target.value = "";
        }}
      />
      <p className="pad sm mut" style={{ margin: 0 }}>
        Read top to bottom in this order. Tap an image to move it earlier.
      </p>
      <div style={{ flex: 1 }} />
      <div className="bar">
        <button className="btn o" onClick={() => back()}>
          Cancel
        </button>
        <button className="btn f grow" disabled={!files.length || busy} onClick={submit}>
          {busy ? "Uploading…" : files.length > 1 ? `Read ${files.length} as one recipe` : "Read recipe"}
        </button>
      </div>
    </>
  );
}

function useUrls(files: File[]) {
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const u = files.map((f) => URL.createObjectURL(f));
    setUrls(u);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [files]);
  return urls;
}

export function LinkScreen() {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = /^https?:\/\/\S+\.\S+/.test(url.trim());

  const paste = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      const m = t.match(/https?:\/\/\S+/);
      if (m) setUrl(m[0]);
      else toast("No link on the clipboard");
    } catch {
      toast("Paste into the box instead");
    }
  };

  const submit = async () => {
    setBusy(true);
    try {
      const job = await api.importLink(url.trim());
      navigate(`/imports/${job.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title="Link" />
      <form
        className="pad"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void submit();
        }}
      >
        <div className="row" style={{ marginBottom: 12 }}>
          <input className="input grow" type="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus aria-label="Recipe link" />
          <button type="button" className="ib" onClick={paste} aria-label="Paste">
            <Icon name="content_paste" />
          </button>
        </div>
        <button className="btn f" style={{ width: "100%" }} disabled={!valid || busy}>
          {busy ? "Sending…" : "Read recipe"}
        </button>
      </form>
    </>
  );
}

export function ManualScreen() {
  return (
    <Editor
      title="New recipe"
      initial={emptyBody()}
      warnings={[]}
      saveLabel="Save"
      onSave={async (body) => {
        const r = await putRecipe(await api.createManual({ body, source: { type: "manual", name: null, author: null, url: null }, warnings: [], sourceImageIds: [], heroImageId: null }));
        navigate(`/r/${r.id}`, { replace: true });
      }}
    />
  );
}
