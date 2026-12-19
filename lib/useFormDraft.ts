"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type SetStateAction } from "react";
import { acknowledgeDraft, DRAFT_ACK, readDraft, type DraftRevision } from "@/lib/offline/draftStorage";
import { isPretending } from "@/lib/tutorials/pretend";
import { useRunAfterMount } from "@/lib/useRunAfterMount";

type Status = "empty" | "saved" | "restored" | "unavailable";
type View<T> = { key?: string; values: T; revision?: string; status: Status };

let activeScope: string | null = null;
const events = new EventTarget();

export function bindDraftScope(scope: string) {
  activeScope = scope;
  events.dispatchEvent(new Event("change"));
  return () => {
    if (activeScope !== scope) return;
    activeScope = null;
    events.dispatchEvent(new Event("change"));
  };
}

function subscribe(callback: () => void) {
  events.addEventListener("change", callback);
  return () => events.removeEventListener("change", callback);
}
const currentScope = () => activeScope;
const noScope = () => null;

export function useDraftScope() {
  return useSyncExternalStore(subscribe, currentScope, noScope);
}

export function useBusinessFormDraft<T extends object>(form: string, record: string, initialValues: () => T) {
  const scope = useDraftScope();
  const key = form && scope && !isPretending() ? `routeflow.draft.${form}:${scope}:${record}` : undefined;
  const [initial] = useState(initialValues);
  const [view, setView] = useState<View<T>>(() => ({ key, values: initial, status: "empty" }));
  const current = useRef<View<T> | null>(null);
  const defaults = useRef(initial);
  const values = view.key === key ? view.values : initial;

  const update = useCallback((next: View<T>) => {
    current.current = next;
    setView(next);
  }, []);

  useRunAfterMount(useCallback(() => {
    if (!key || current.current?.key === key) return;
    defaults.current = initialValues();
    try {
      const saved = readDraft<T>(key);
      update({ key, values: saved ? { ...defaults.current, ...saved.values } : defaults.current,
        revision: saved?.revision, status: saved ? "restored" : "empty" });
    } catch {
      update({ key, values: defaults.current, status: "unavailable" });
    }
  }, [initialValues, key, update]));

  useEffect(() => {
    if (!key) return;
    const clear = (revision: string | undefined) => {
      const state = current.current;
      if (state?.key === key && revision && state.revision === revision) {
        update({ key, values: defaults.current, status: "empty" });
      }
    };
    const receive = (event: Event) => {
      const { detail } = event as CustomEvent<DraftRevision>;
      if (detail.key === key) clear(detail.revision);
    };
    const storage = (event: StorageEvent) => {
      if (event.key !== key || event.newValue !== null || !event.oldValue) return;
      try { clear((JSON.parse(event.oldValue) as { revision?: string }).revision); }
      catch { /* An invalid draft cannot acknowledge an edit. */ }
    };
    window.addEventListener(DRAFT_ACK, receive);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener(DRAFT_ACK, receive);
      window.removeEventListener("storage", storage);
    };
  }, [key, update]);

  function field<K extends keyof T>(name: K): [T[K], (action: SetStateAction<T[K]>) => void] {
    return [values[name], action => {
      const prior = current.current;
      const previous = prior && prior.key === key ? prior.values : initial;
      const value = typeof action === "function" ? (action as (before: T[K]) => T[K])(previous[name]) : action;
      const next = { ...previous, [name]: value };
      const revision = crypto.randomUUID();
      let status: Status = "empty";
      if (key) {
        try {
          localStorage.setItem(key, JSON.stringify({ revision, values: next }));
          status = "saved";
        } catch { status = "unavailable"; }
      }
      update({ key, values: next, revision, status });
    }];
  }

  function revision() {
    const prior = current.current;
    return prior?.key === key ? prior?.revision : undefined;
  }

  function clearSubmitted(submitted: string | undefined, reset?: T) {
    if (!submitted || submitted !== revision()) return;
    if (key) {
      try {
        const stored = readDraft(key);
        if (stored && stored.revision !== submitted) return;
        if (stored && !acknowledgeDraft({ key, revision: submitted })) return;
      } catch { return; }
    }
    if (reset) defaults.current = reset;
    update({ key, values: defaults.current, status: "empty" });
  }

  function requestHeaders(submitted: string | undefined): Record<string, string> {
    if (!submitted || !scope) return {};
    return { "Idempotency-Key": submitted, "x-routeflow-sync-scope": scope };
  }

  return { key, scope, field, revision, clearSubmitted, requestHeaders, status: view.key === key ? view.status : "empty" };
}
