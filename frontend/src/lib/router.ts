// Minimal hash router: URLs like /#/orders/12 work on any static host (XAMPP, Apache)
// without server rewrites, and the browser Back button just works.
import { useSyncExternalStore } from "react";

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

const readPath = () => {
  const raw = window.location.hash.replace(/^#/, "") || "/";
  return raw.startsWith("/") ? raw : `/${raw}`;
};

/** Current path (without query) and its query params. */
export function useRoute() {
  const full = useSyncExternalStore(subscribe, readPath, () => "/");
  const [path, query = ""] = full.split("?");
  const segments = path.split("/").filter(Boolean);
  return { path, segments, query: new URLSearchParams(query) };
}

export function navigate(to: string, replace = false) {
  const url = `#${to.startsWith("/") ? to : `/${to}`}`;
  if (replace) window.location.replace(url);
  else window.location.hash = url;
  window.scrollTo({ top: 0 });
}

/** Updates query params on the current path without adding a history entry. */
export function setQuery(params: Record<string, string | number | null | undefined>) {
  const [path, q = ""] = readPath().split("?");
  const p = new URLSearchParams(q);
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") p.delete(k);
    else p.set(k, String(v));
  }
  const s = p.toString();
  window.location.replace(`#${path}${s ? `?${s}` : ""}`);
}
