"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { FieldInput } from "@/components/FieldInput";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import { useCallback, useState } from "react";
import GroupTerritoryEditor from "@/components/GroupTerritoryEditor";
import type { DistrictProperties } from "@/lib/types";
import { faNum } from "@/lib/format";
import { ChipGroup } from "@/components/mobile/ChipGroup";
import CardTable from "@/components/CardTable";
import BottomSheet from "@/components/mobile/BottomSheet";

interface GroupRow {
  id: number;
  name: string;
  slug: string;
  color: string | null;
  active: number;
  district_count: number;
  user_count: number;
  assign_mode: string;
}

const ASSIGN_OPTIONS = [
  { id: "pool", label: "در استخر بماند" },
  { id: "round_robin", label: "نوبتی" },
  { id: "least_open", label: "کم‌کارترین" },
];

export default function AdminGroupsPage() {
  const [groups, setGroups] = useState<GroupRow[] | null>(null);
  const [palette, setPalette] = useState<string[]>([]);
  const [districts, setDistricts] = useState<DistrictProperties[]>([]);
  const draft = useBusinessFormDraft("group.v1","new",() => ({ name:"",color:null as string | null }));
  const [name,setName] = draft.field("name");
  // Deleting a group cannot be undone, so it takes a second tap on an explicitly worded button.
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [color,setColor] = draft.field("color");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [gRes, dRes] = await Promise.all([fetch("/api/admin/groups"), fetch("/api/districts")]);
    const gData = await gRes.json();
    const dData = await dRes.json();
    setGroups(gData.groups ?? []);
    setPalette(gData.palette ?? []);
    setColor((c) => c ?? gData.palette?.[0] ?? null);
    setDistricts(dData.districts ?? []);
  }, []);

  useRunAfterMount(load);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const revision = draft.revision();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/groups", {
        method: "POST",
        headers: { "Content-Type":"application/json", ...(revision ? { "Idempotency-Key":revision } : {}),
          ...(draft.scope ? { "x-routeflow-sync-scope":draft.scope } : {}) },
        body: JSON.stringify({ name: name.trim(), color }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(friendlyError(data.error, "گروه ساخته نشد؛ دوباره تلاش کنید"));
        return;
      }
      draft.clearSubmitted(revision,{ name:"",color });
      await load();
    } finally {
      setBusy(false);
    }
  }

  const renamedGroup = groups?.find((group) => group.id === renaming?.id);
  function closeRename() {
    if (renameSaving) return;
    setRenaming(null);
    setRenameError(null);
  }
  async function rename(event: React.FormEvent) {
    event.preventDefault();
    if (!renaming || renameSaving || !renaming.name.trim()) return;
    const next = renaming.name.trim();
    if (next === renamedGroup?.name) return closeRename();
    setRenameError(null);
    setRenameSaving(true);
    try {
      const response = await fetch(`/api/admin/groups/${renaming.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(friendlyError(data.error, "نام گروه تغییر نکرد؛ دوباره تلاش کنید"));
      setGroups((current) => current?.map((group) => group.id === renaming.id ? { ...group, name: next } : group) ?? null);
      setRenaming(null);
    } catch (reason) {
      setRenameError(friendlyError(reason instanceof Error ? reason.message : null, "نام گروه تغییر نکرد؛ دوباره تلاش کنید"));
    } finally {
      setRenameSaving(false);
    }
  }

  async function recolor(g: GroupRow, next: string) {
    const res = await fetch(`/api/admin/groups/${g.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ color: next }),
    });
    if (res.ok) await load();
  }

  async function setAssign(g: GroupRow, mode: string) {
    if (!mode || mode === g.assign_mode) return;
    const res = await fetch(`/api/admin/groups/${g.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assign_mode: mode }),
    });
    if (res.ok) await load();
  }

  async function remove(g: GroupRow) {
    setConfirmingId(null);
    const res = await fetch(`/api/admin/groups/${g.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok || !data.ok) setError(friendlyError(data.error, "گروه حذف نشد؛ دوباره تلاش کنید"));
    else {
      setError(null);
      await load();
    }
  }

  return (
    <>
    <div className="flex flex-col gap-[var(--space-4)]" data-preline-demo>

      {error && (
        <p role="alert" className="rounded-md border border-crit/40 bg-crit/10 px-3 py-2 text-sm text-crit">
          {error}
        </p>
      )}

      <form onSubmit={create} className="rounded-lg border border-border bg-surface p-4">
        <h2 className="sechead__title mb-3">گروه تازه</h2>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex flex-col gap-1 text-xs text-text-muted">نام گروه<FieldInput
            value={name}
            onChange={(e) => setName(e.target.value)}
           
            className="min-w-48 flex-1 text-right text-text w-full"
          /></label>
          {/* Fixed palette, not a colour picker: these tints share the map with the
              coverage-status colours, and a free-form choice could land on the exact red
              that already means "not allowed" there. */}
          <div className="flex gap-1.5" role="radiogroup" aria-label="رنگ گروه">
            {palette.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={c}
                onClick={() => setColor(c)}
                style={{ background: c }}
                className={`grid place-items-center transition-transform ${
                  color === c ? "scale-110 ring-2 ring-text ring-offset-2 ring-offset-[var(--surface)]" : "opacity-70"
                }`}
              >
                {color === c ? <Icon name="check" size="sm" className="text-[var(--surface)]" /> : null}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="inline-flex items-center justify-center gap-[var(--space-2)] cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-[filter,opacity] hover:enabled:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name="plus" size="md" />
            ساخت گروه
          </button>
        </div>
      </form>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="sechead__title mb-3">گروه‌های موجود</h2>
        {groups === null ? (
          <p className="text-sm text-text-muted">در حال بارگذاری…</p>
        ) : groups.length === 0 ? (
          <p className="text-sm text-text-muted">هنوز گروهی نساخته‌اید. نام گروه را بنویسید و «ساخت گروه» را بزنید.</p>
        ) : (
          <CardTable className="people-directory">
            <thead><tr><th scope="col">گروه</th><th scope="col">اعضا و محدوده‌ها</th><th scope="col">تقسیم سرنخ</th><th scope="col">رنگ</th><th scope="col"><span className="sr-only">عملیات</span></th></tr></thead>
            <tbody>
            {groups.map((g) => (
              <tr key={g.id}>
                <td>
                  <span className="people-directory__profile">
                    <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{ background: g.color ?? "var(--neutral)" }} />
                    <strong>{g.name}</strong>
                  </span>
                </td>
                <td className="text-xs text-text-muted">
                  {faNum(g.district_count)} محدوده · {faNum(g.user_count)} کاربر
                </td>
                <td>
                  <p className="mb-1 text-xs text-text-muted">سرنخ تازهٔ بدون صاحب</p>
                  <ChipGroup wrap group={{ id: `assign-${g.id}`, label: `تقسیم سرنخ ${g.name}`, mode: "single", value: g.assign_mode, options: ASSIGN_OPTIONS, onChange: (v) => void setAssign(g, v as string) }} />
                </td>
                <td><div className="flex flex-wrap gap-1">
                  {palette.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`رنگ ${c} برای ${g.name}`}
                      aria-pressed={g.color === c}
                      onClick={() => recolor(g, c)}
                      className="touch grid min-w-11 place-items-center rounded"
                    >
                      <span className="grid size-6 place-items-center rounded-full" style={{ background: c }}>
                        {g.color === c ? <Icon name="check" size="sm" className="text-[var(--surface)]" /> : null}
                      </span>
                    </button>
                  ))}
                </div></td>
                <td>
                  <button
                    type="button"
                    onClick={() => setRenaming({ id: g.id, name: g.name })}
                    className="btn ghost touch text-xs"
                  >
                    <Icon name="edit" size="md" />
                    تغییر نام گروه
                  </button>
                {confirmingId === g.id ? (
                  <span className="flex flex-wrap items-center gap-[var(--space-2)] text-xs">
                    <span className="text-text-muted">محدوده‌های «{g.name}» بدون گروه می‌شوند و این کار برگشت ندارد.</span>
                    <button
                      type="button"
                      onClick={() => remove(g)}
                      className="cursor-pointer text-crit transition-colors hover:underline"
                    >
                      <Icon name="trash" size="md" />
                      حذف همیشگی گروه «{g.name}»
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingId(null)}
                      className="cursor-pointer text-text-muted transition-colors hover:text-text"
                    >
                      <Icon name="x" size="md" />
                      انصراف از حذف گروه
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingId(g.id)}
                    className="btn ghost touch text-xs"
                  >
                    <Icon name="trash" size="md" />
                    حذف گروه
                  </button>
                )}
                </td>
              </tr>
            ))}
            </tbody>
          </CardTable>
        )}
      </section>
      {renaming && (
        <BottomSheet open title="تغییر نام گروه" closeLabel="بستن ویرایش گروه" onClose={closeRename}
          dirty={renaming.name !== renamedGroup?.name && !renameSaving}>
          <form className="grid gap-3 p-3" onSubmit={rename}>
            <label className="grid gap-1">نام گروه
              <FieldInput value={renaming.name} disabled={renameSaving} aria-invalid={Boolean(renameError)}
                aria-describedby={renameError ? "group-rename-error" : undefined}
                onChange={(event) => { setRenameError(null); setRenaming({ ...renaming, name: event.target.value }); }} />
            </label>
            {renameError && <p id="group-rename-error" className="text-crit" role="alert">{renameError}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn solid touch" disabled={renameSaving || !renaming.name.trim()}>
                <Icon name="save" size="sm" /> {renameSaving ? "در حال ذخیره…" : "ذخیرهٔ نام گروه"}
              </button>
              <button type="button" className="btn ghost touch" disabled={renameSaving} onClick={closeRename}>
                <Icon name="x" size="sm" /> انصراف از ویرایش
              </button>
            </div>
          </form>
        </BottomSheet>
      )}

      {groups && groups.length > 0 && (
        <GroupTerritoryEditor districts={districts} groups={groups} onSaved={load} />
      )}
    </div>    </>
  );
}
