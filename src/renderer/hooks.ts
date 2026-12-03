import { useEffect, useRef, useState } from "react";
import type { Settings } from "../shared/contracts";
export function useSavedDraft<T extends object>(saved: T) {
  const [draft, setDraft] = useState(saved);
  const previous = useRef(saved);
  const revision = JSON.stringify(saved);
  useEffect(() => {
    const next = JSON.parse(revision) as T;
    const before = previous.current;
    setDraft((current) => {
      const merged = { ...current };
      for (const key of Object.keys(next) as (keyof T)[])
        if (
          JSON.stringify(current[key]) === JSON.stringify(before[key]) ||
          JSON.stringify(next[key]) !== JSON.stringify(before[key])
        )
          merged[key] = next[key];
      return merged;
    });
    previous.current = next;
  }, [revision]);
  return [draft, setDraft] as const;
}
export function useAppearance(appearance: Settings["appearance"] | undefined) {
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = appearance?.theme ?? "default";
    root.dataset.appearance = appearance?.mode ?? "glass";
    root.dataset.motion = appearance?.reduceMotion ? "reduced" : "system";
    root.style.setProperty(
      "--surface-strength",
      String(appearance?.surfaceStrength ?? 0.9),
    );
  }, [
    appearance?.theme,
    appearance?.mode,
    appearance?.surfaceStrength,
    appearance?.reduceMotion,
  ]);
}
export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => {
    const mediaMatches =
      typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
    const datasetReduced =
      typeof document !== "undefined" &&
      document.documentElement.dataset.motion === "reduced";
    return Boolean(mediaMatches || datasetReduced);
  });
  useEffect(() => {
    const update = () => {
      const mediaMatches =
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      const datasetReduced =
        typeof document !== "undefined" &&
        document.documentElement.dataset.motion === "reduced";
      setReduced(Boolean(mediaMatches || datasetReduced));
    };

    let media: MediaQueryList | undefined;
    if (typeof matchMedia === "function") {
      media = matchMedia("(prefers-reduced-motion: reduce)");
      media.addEventListener("change", update);
    }

    let observer: MutationObserver | undefined;
    if (
      typeof MutationObserver !== "undefined" &&
      typeof document !== "undefined"
    ) {
      observer = new MutationObserver(update);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-motion"],
      });
    }

    return () => {
      media?.removeEventListener("change", update);
      observer?.disconnect();
    };
  }, []);
  return reduced;
}
