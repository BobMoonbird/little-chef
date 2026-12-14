import { type ReactNode, useMemo, useState } from "react";
import type { Ingredient, RecipeBody, Step, Warning } from "@little-chef/shared";
import { formatAmount, parseAmount, findDurations } from "@little-chef/shared";
import { Icon, TopBar, toast } from "../ui";

interface Props {
  title: string;
  initial: RecipeBody;
  warnings: Warning[];
  header?: ReactNode;
  saveLabel: string;
  onSave: (body: RecipeBody) => Promise<void>;
  onDiscard?: () => void;
  discardLabel?: string;
}

/** Editing rows: amounts and names as typed, turned back into the schema on save. */
interface IngRow {
  key: string;
  amount: string;
  text: string;
  base: Ingredient;
}
interface StepRow {
  key: string;
  title: string;
  text: string;
  minutes: string;
  critical: string;
  base: Step;
}

let k = 0;
const key = () => `k${k++}`;

const minutesText = (sec: number | null) => (sec == null ? "" : String(Math.round((sec / 60) * 100) / 100));

function toRows(b: RecipeBody) {
  return {
    ings: b.ingredients.map((i): IngRow => ({ key: key(), amount: formatAmount(i.quantity, i.quantityMax, i.unit), text: i.prep ? `${i.name}, ${i.prep}` : i.name, base: i })),
    steps: b.steps.map((s): StepRow => ({ key: key(), title: s.title, text: s.text, minutes: minutesText(s.durationSec), critical: s.critical ?? "", base: s })),
  };
}

const blankIng = (): Ingredient => ({ group: null, quantity: null, quantityMax: null, unit: null, name: "", prep: null, optional: false, original: "" });
const blankStep = (): Step => ({ title: "", text: "", durationSec: null, timerLabel: null, temperatureC: null, critical: null, imageIds: [] });

export function Editor({ title, initial, warnings, header, saveLabel, onSave, onDiscard, discardLabel = "Discard" }: Props) {
  const rows0 = useMemo(() => toRows(initial), [initial]);
  const [name, setName] = useState(initial.title);
  const [servings, setServings] = useState(initial.servings == null ? "" : String(initial.servings));
  const [activeMin, setActive] = useState(initial.activeMin == null ? "" : String(initial.activeMin));
  const [totalMin, setTotal] = useState(initial.totalMin == null ? "" : String(initial.totalMin));
  const [ings, setIngs] = useState(rows0.ings);
  const [steps, setSteps] = useState(rows0.steps);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  // Warnings point at original positions; keep them on the row they were about.
  const warnFor = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of warnings) {
      const [kind, idx] = w.path.split(".");
      if (kind === "ingredients" && idx != null) {
        const r = rows0.ings[Number(idx)];
        if (r) m.set(r.key, w.message);
      } else if (kind === "steps" && idx != null) {
        const r = rows0.steps[Number(idx)];
        if (r) m.set(r.key, w.message);
      } else m.set(w.path, w.message);
    }
    return m;
  }, [warnings, rows0]);

  const badAmount = (r: IngRow) => !parseAmount(r.amount, r.text).ok;
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));

  const build = (): RecipeBody | null => {
    if (!name.trim()) return null;
    if (ings.some(badAmount)) return null;
    const sv = num(servings);
    return {
      ...initial,
      title: name.trim(),
      servings: sv != null && sv > 0 ? sv : null,
      activeMin: num(activeMin) != null ? Math.round(num(activeMin)!) : null,
      totalMin: num(totalMin) != null ? Math.round(num(totalMin)!) : null,
      ingredients: ings
        .filter((r) => r.text.trim())
        .map((r) => {
          const comma = r.text.indexOf(",");
          const nm = (comma > 0 ? r.text.slice(0, comma) : r.text).trim();
          const prep = comma > 0 ? r.text.slice(comma + 1).trim() || null : null;
          const a = parseAmount(r.amount, nm);
          const changed = r.amount !== formatAmount(r.base.quantity, r.base.quantityMax, r.base.unit) || r.text !== (r.base.prep ? `${r.base.name}, ${r.base.prep}` : r.base.name);
          return {
            ...r.base,
            quantity: a.quantity,
            quantityMax: a.quantityMax,
            unit: a.unit,
            name: nm,
            prep,
            original: r.base.original && !changed ? r.base.original : [r.amount, r.text].filter(Boolean).join(" "),
          };
        }),
      steps: steps
        .filter((s) => s.text.trim())
        .map((s) => {
          const m = num(s.minutes);
          const text = s.text.trim();
          return {
            ...s.base,
            title: s.title.trim() || text.split(/[.,;]/)[0]!.split(/\s+/).slice(0, 5).join(" "),
            text,
            durationSec: m != null && m > 0 ? Math.round(m * 60) : null,
            critical: s.critical.trim() || null,
          };
        }),
    };
  };

  const save = async () => {
    setTried(true);
    const body = build();
    if (!body) {
      toast(!name.trim() ? "Give the recipe a title" : "Fix the highlighted amounts");
      return;
    }
    setBusy(true);
    try {
      await onSave(body);
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  const setIng = (i: number, p: Partial<IngRow>) => setIngs(ings.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const setStep = (i: number, p: Partial<StepRow>) => setSteps(steps.map((r, j) => (j === i ? { ...r, ...p } : r)));

  let lastGroup: string | null = null;

  return (
    <>
      <TopBar title={title} />
      {header}
      <div className="pad">
        <div className={`field ${tried && !name.trim() ? "flag" : ""}`}>
          <label htmlFor="ed-title">Title</label>
          <input id="ed-title" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className={warnFor.has("servings") ? "flag" : ""}>
          <div className="field">
            <label htmlFor="ed-serves">Serves</label>
            <input id="ed-serves" inputMode="decimal" value={servings} onChange={(e) => setServings(e.target.value)} placeholder="?" />
          </div>
          {warnFor.has("servings") && <small>{warnFor.get("servings")}</small>}
        </div>
        <div className="field">
          <label htmlFor="ed-active">Hands-on</label>
          <input id="ed-active" inputMode="numeric" value={activeMin} onChange={(e) => setActive(e.target.value)} placeholder="min" />
          <label htmlFor="ed-total" style={{ width: "auto" }}>
            Total
          </label>
          <input id="ed-total" inputMode="numeric" value={totalMin} onChange={(e) => setTotal(e.target.value)} placeholder="min" />
        </div>

        <h3 style={{ margin: "20px 0 4px", fontSize: 17 }}>Ingredients</h3>
        {ings.map((r, i) => {
          const g = r.base.group;
          const showGroup = g && g !== lastGroup;
          lastGroup = g;
          const warn = warnFor.get(r.key);
          const bad = badAmount(r);
          return (
            <div key={r.key}>
              {showGroup && <div className="grp">{g}</div>}
              <div className={warn || bad ? "flag" : ""}>
                <div className="field" style={{ border: 0 }}>
                  <input className="amt" value={r.amount} onChange={(e) => setIng(i, { amount: e.target.value })} placeholder="amount" aria-label={`Amount ${i + 1}`} />
                  <input style={{ fontWeight: 500 }} value={r.text} onChange={(e) => setIng(i, { text: e.target.value })} placeholder="ingredient, prep" aria-label={`Ingredient ${i + 1}`} />
                  <button className="ib" onClick={() => setIngs(ings.filter((_, j) => j !== i))} aria-label={`Remove ingredient ${i + 1}`}>
                    <Icon name="remove" />
                  </button>
                </div>
                {bad ? <small>Write it like 200 g, 1–2 or ½ tsp</small> : warn ? <small>{warn}</small> : null}
              </div>
            </div>
          );
        })}
        <button className="btn x" onClick={() => setIngs([...ings, { key: key(), amount: "", text: "", base: { ...blankIng(), group: ings.at(-1)?.base.group ?? null } }])}>
          <Icon name="add" />
          Ingredient
        </button>

        <h3 style={{ margin: "20px 0 8px", fontSize: 17 }}>Steps</h3>
        {steps.map((s, i) => {
          const warn = warnFor.get(s.key);
          const found = !s.minutes && findDurations(s.text)[0];
          return (
            <div key={s.key} className={`estep ${warn ? "flag" : ""}`} style={warn ? { margin: "0 0 10px" } : undefined}>
              <div className="row">
                <span className="num">{i + 1}</span>
                <input value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} placeholder="Short header" aria-label={`Step ${i + 1} header`} />
                <button className="ib" onClick={() => setSteps(steps.filter((_, j) => j !== i))} aria-label={`Remove step ${i + 1}`}>
                  <Icon name="remove" />
                </button>
              </div>
              <textarea rows={3} value={s.text} onChange={(e) => setStep(i, { text: e.target.value })} aria-label={`Step ${i + 1} text`} />
              <div className="edrow">
                <Icon name="timer" className="mut" />
                <input
                  inputMode="decimal"
                  value={s.minutes}
                  onChange={(e) => setStep(i, { minutes: e.target.value })}
                  placeholder={found ? `${Math.round(found.seconds / 60)}?` : "–"}
                  style={{ width: 56, border: 0, background: "none", outline: "none", fontWeight: 600 }}
                  aria-label={`Step ${i + 1} timer in minutes`}
                />
                <span className="sm mut">min</span>
                <Icon name="priority_high" className="mut" />
                <input
                  value={s.critical}
                  onChange={(e) => setStep(i, { critical: e.target.value })}
                  placeholder="Key point"
                  className="grow"
                  style={{ border: 0, background: "none", outline: "none" }}
                  aria-label={`Step ${i + 1} key point`}
                />
              </div>
              {warn && <small>{warn}</small>}
            </div>
          );
        })}
        <button className="btn x" onClick={() => setSteps([...steps, { key: key(), title: "", text: "", minutes: "", critical: "", base: blankStep() }])}>
          <Icon name="add" />
          Step
        </button>
      </div>
      <div className="bar">
        {onDiscard && (
          <button className="btn o" onClick={onDiscard} disabled={busy}>
            {discardLabel}
          </button>
        )}
        <button className="btn f grow" onClick={save} disabled={busy}>
          {busy ? "Saving…" : saveLabel}
        </button>
      </div>
    </>
  );
}
