import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import type { IconName } from "./icons";
import { back } from "./router";
import { media } from "./api";

export function Icon({ name, fill, className = "" }: { name: IconName; fill?: boolean; className?: string }) {
  return (
    <span className={`ms ${fill ? "fill" : ""} ${className}`} aria-hidden="true">
      {name}
    </span>
  );
}

export function TopBar({ title, right, onBack, noBack }: { title?: ReactNode; right?: ReactNode; onBack?: () => void; noBack?: boolean }) {
  return (
    <div className="top">
      {!noBack && (
        <button className="ib" onClick={onBack ?? (() => back())} aria-label="Back">
          <Icon name="arrow_back" />
        </button>
      )}
      {typeof title === "string" ? <h2>{title}</h2> : title ?? <span className="grow" />}
      {right}
    </div>
  );
}

/** Recipe image, or a quiet placeholder when there is none. */
export function Thumb({ id, alt = "", thumb = true, className = "th" }: { id: string | null | undefined; alt?: string; thumb?: boolean; className?: string }) {
  if (!id)
    return (
      <span className={`${className} ph`}>
        <Icon name="skillet" />
      </span>
    );
  return <img className={className} src={media(id, thumb)} alt={alt} loading="lazy" />;
}

// ---- overlays: one sheet, one toast, one image viewer at a time -------------

type Overlay = { sheet: ReactNode | null; toast: { text: string; action?: string; onAction?: () => void } | null; viewer: string[] | null };
let state: Overlay = { sheet: null, toast: null, viewer: null };
const subs = new Set<() => void>();
const set = (p: Partial<Overlay>) => {
  state = { ...state, ...p };
  subs.forEach((s) => s());
};
const useOverlay = () =>
  useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => state,
  );

export const openSheet = (node: ReactNode) => set({ sheet: node });
export const closeSheet = () => set({ sheet: null });
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, action?: string, onAction?: () => void) {
  clearTimeout(toastTimer);
  set({ toast: { text, action, onAction } });
  toastTimer = setTimeout(() => set({ toast: null }), action ? 6000 : 3500);
}
export const viewImages = (ids: string[]) => set({ viewer: ids });

export function Overlays() {
  const o = useOverlay();
  useEffect(() => {
    if (!o.sheet) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && closeSheet();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [o.sheet]);
  return (
    <>
      {o.sheet && (
        <>
          <div className="scrim" onClick={closeSheet} />
          <div className="sheet" role="dialog" aria-modal="true">
            <div className="grab" />
            {o.sheet}
          </div>
        </>
      )}
      {o.toast && (
        <div className="toast" role="status">
          <span className="grow">{o.toast.text}</span>
          {o.toast.action && (
            <button
              onClick={() => {
                set({ toast: null });
                o.toast?.onAction?.();
              }}
            >
              {o.toast.action}
            </button>
          )}
        </div>
      )}
      {o.viewer && (
        <div className="viewer" role="dialog" aria-modal="true">
          <div className="imgs">
            {o.viewer.map((id) => (
              <img key={id} src={media(id)} alt="" />
            ))}
          </div>
          <button className="ib" onClick={() => set({ viewer: null })} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>
      )}
    </>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <div className={`spin ${small ? "s" : ""}`} role="progressbar" aria-label="Loading" />;
}

export function Empty({ icon, children }: { icon: IconName; children: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <div>{children}</div>
    </div>
  );
}
