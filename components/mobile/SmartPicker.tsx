"use client";

import { useMemo, useState, type ReactNode } from "react";
import { HelpHint, HelpRow } from "@/components/meridian/HelpHint";
import { Icon } from "@/components/meridian/Icon";
import BottomSheet from "@/components/mobile/BottomSheet";
import { AnswerButton, AnswerList, AnswerSearch, GoButton, SkipButton } from "@/components/tapflow/Answer";
import { getRecentsUser } from "@/lib/recentsUser";
import { matchesQuery } from "@/lib/persian";
import { loadHistory, rank, record, saveHistory, usual, type History } from "@/lib/recents";

/** Clock read kept out of render: only called from the tap handler. */
const stamp = () => Date.now();

/** Choose one thing from a list without typing: a customer, a product, a place.
 *
 *  Closed, it is a 52 px field showing the choice. Open, it is a sheet that starts with what this
 *  person picks most (their "usual", only things actually used before), then a search box and the
 *  ranked list. The search box is NOT focused when there is a usual to tap, so the keyboard stays
 *  down until someone asks for it. `scope` names the kind of thing ("customers"), keeping
 *  histories apart; the history is per person and per device (lib/recents). */
export default function SmartPicker({
  scope,
  label,
  items,
  value,
  multiple,
  onChange,
  placeholder,
  clearLabel,
  pinned,
  create,
  manage,
  renderLabel,
}: {
  scope: string;
  /** What is being chosen, as a word -- the sheet's title and the field's accessible name. */
  label: string;
  items: { id: string; label: string }[];
  /** The chosen id, or "". */
  value: string;
  /** With these selected ids, picking an item toggles it and keeps the sheet open. */
  multiple?: string[];
  onChange: (id: string) => void;
  placeholder?: string;
  /** If given, an extra row that clears the choice («بدون انتخاب»). */
  clearLabel?: string;
  /** Ids the screen knows belong first (F62: this customer's usual products), shown above
   *  this person's own «پرکاربردها» under their own heading. Nothing is hidden by it. */
  pinned?: { label: string; ids: string[] };
  create?: PickerCreateAction;
  manage?: { label: string; href: string };
  renderLabel?: (item: { id: string; label: string }) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [history, setHistory] = useState<History>({});

  const chosen = (multiple ?? [value]).map((id) => items.find((item) => item.id === id)?.label).filter(Boolean).join("، ");
  const ordered = scope === "admin-roles";
  const ranked = useMemo(() => ordered ? items.filter((item) => matchesQuery(item.label, q)) : rank(items, history, q, 0, 8), [ordered, items, history, q]);
  const more = useMemo(() => items.filter((i) => rank([i], history, q, 0, 1).length > 0).length - ranked.length, [items, history, q, ranked]);
  const first = useMemo(
    () => (q || !pinned ? [] : pinned.ids.map((id) => items.find((i) => i.id === id)).filter((i): i is (typeof items)[number] => !!i)),
    [items, pinned, q],
  );
  const frequent = useMemo(
    () => (q ? [] : usual(items, history, 5).filter((i) => !first.some((f) => f.id === i.id))),
    [items, history, q, first],
  );

  const show = () => {
    setHistory(ordered ? {} : loadHistory(getRecentsUser(), scope));
    setQ("");
    setOpen(true);
  };
  const pick = (id: string) => {
    const next = record(history, id, stamp());
    setHistory(next);
    if (!ordered) saveHistory(getRecentsUser(), scope, next);
    onChange(id);
    if (!multiple) setOpen(false);
  };

  return (
    <>
      <button type="button" className="picker-trigger" aria-haspopup="dialog" aria-label={chosen ? `${label}: ${chosen}` : label} onClick={show}>
        <span className={chosen ? "" : "picker-trigger__empty"}>{chosen || (placeholder ?? `انتخاب ${label}`)}</span>
        <Icon name="chevron-down" size="md" />
      </button>
      <BottomSheet open={open} title={label} onClose={() => setOpen(false)} closeLabel="بستن فهرست">
        <div className="smartpicker">
          {!ordered && <HelpRow>
            <HelpHint title={`انتخاب ${label}`} label={`راهنمای انتخاب ${label}`}>
              <p className="mhelp__what">موردهایی که بیشتر انتخاب کرده‌اید بالای فهرست می‌آیند و با یک لمس انتخاب می‌شوند.</p>
              <p className="mhelp__how">برای پیدا کردن بقیه، نام را در کادر جستجو بنویسید.</p>
            </HelpHint>
          </HelpRow>}
          {first.length > 0 && pinned && (
            <>
              <div className="tf-group">{pinned.label}</div>
              <div className="tf-grid">
                {first.map((i) => (
                  <AnswerButton key={i.id} icon="repeat" selected={multiple ? multiple.includes(i.id) : i.id === value} onPress={() => pick(i.id)}>
                    {renderLabel ? renderLabel(i) : i.label}
                  </AnswerButton>
                ))}
              </div>
            </>
          )}
          {frequent.length > 0 && (
            <>
              <div className="tf-group">پرکاربردها</div>
              <div className="tf-grid">
                {frequent.map((i) => (
                  <AnswerButton key={i.id} icon="star" selected={multiple?.includes(i.id)} onPress={() => pick(i.id)}>
                    {renderLabel ? renderLabel(i) : i.label}
                  </AnswerButton>
                ))}
              </div>
            </>
          )}
          <AnswerSearch value={q} onChange={setQ} label={`جستجوی ${label}`} autoFocus={scope !== "admin-groups" && frequent.length === 0 && first.length === 0} />
          {multiple ? (
            <div className="tf-grid" role="group" aria-label={`فهرست ${label}`}>
              {ranked.map((item) => (
                <AnswerButton key={item.id} selected={multiple.includes(item.id)} onPress={() => pick(item.id)}>
                  {renderLabel ? renderLabel(item) : item.label}
                </AnswerButton>
              ))}
              {ranked.length === 0 && <p className="tf-note" role="status">نتیجه‌ای پیدا نشد</p>}
            </div>
          ) : (
            <AnswerList label={`فهرست ${label}`} items={ranked} selected={value} onPick={pick} renderLabel={renderLabel} />
          )}
          {create && open && <PickerCreate create={create} initial={q} onCreated={pick} />}
          {manage && <a className="block min-h-11 py-2 text-accent" href={manage.href}>{manage.label}</a>}
          {more > 0 && <p className="tf-note">برای دیدن بقیه نام را جستجو کنید</p>}
          {multiple && <GoButton onPress={() => setOpen(false)}>پایان انتخاب</GoButton>}
          {clearLabel && value !== "" && (
            <SkipButton
              icon="x"
              onPress={() => {
                onChange("");
                setOpen(false);
              }}
            >
              {clearLabel}
            </SkipButton>
          )}
        </div>
      </BottomSheet>
    </>
  );
}

export type PickerCreateAction = { label: string; field: string; submit: (name: string) => Promise<string> };

export function PickerCreate({ create, initial = "", onCreated }: { create: PickerCreateAction; initial?: string; onCreated: (id: string, name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  return draft === null ? (
    <AnswerButton icon="plus" onPress={() => setDraft(initial.trim())}>{create.label}</AnswerButton>
  ) : (
    <div className="flex flex-col gap-2">
      <label>{create.field}
        <input className="block w-full rounded border border-border bg-surface p-2" value={draft} maxLength={60}
          onChange={(event) => setDraft(event.target.value)} disabled={saving} />
      </label>
      {error && <p role="alert">{error}</p>}
      <AnswerButton icon="plus" isDisabled={saving || !draft.trim()} onPress={async () => {
        setSaving(true);
        setError("");
        try {
          const name = draft.trim();
          const id = await create.submit(name);
          setDraft(null);
          onCreated(id, name);
        } catch (e) {
          setError(e instanceof Error ? e.message : "ذخیره نشد؛ دوباره تلاش کنید");
        } finally {
          setSaving(false);
        }
      }}>{saving ? "در حال ذخیره…" : create.label}</AnswerButton>
      <SkipButton icon="x" onPress={() => { setDraft(null); setError(""); }} isDisabled={saving}>انصراف</SkipButton>
    </div>
  );
}
