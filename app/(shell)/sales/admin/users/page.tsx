"use client";

import { Button } from "@heroui/react";
import RoleHierarchy from "@/components/admin/RoleHierarchy";
import UserGroupField from "@/components/admin/UserGroupField";
import UserRoleField from "@/components/admin/UserRoleField";
import { allowsMultipleGroups, groupAssignmentRole, hasAllGroups } from "@/lib/userGroups";
import { sendUpload } from "@/lib/uploads/send";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import { FieldInput } from "@/components/FieldInput";
import { PasswordInput } from "@/components/TextInput";
import { FieldPassword } from "@/components/PasswordRoll";
import { useUndoableAction } from "@/components/tapflow/useUndoableAction";
import { labelCells } from "@/lib/tableCards";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import { useCallback, useRef, useState } from "react";
import { generatePassword } from "@/lib/credentials";

import Avatar from "@/components/meridian/Avatar";
import UserAddFlow from "@/components/flows/UserAddFlow";
import HandoverCard from "@/components/admin/HandoverCard";
import LeaveCard from "@/components/admin/LeaveCard";
import AssetsCard from "@/components/admin/AssetsCard";
import { isPlatformOwner, MANAGE_ROLES, ROLE_LABEL, type Role } from "@/lib/roles";
import { faJalaliDate } from "@/lib/jalali";
import { AVATAR_PRESETS } from "@/lib/avatarPresets";

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  roles: Role[];
  group_id: number | null;
  additional_group_ids: number[];
  staff_code: string | null;
  phone: string | null;
  telegram_chat_id: string | null;
  active: number;
  location_consent_at: string | null;
  created_at: string;
  /** The avatar route to render, or null for the initials fallback. */
  avatar_url: string | null;
  /** Newest successful sign-in from the login log (F110), or null. */
  last_sign_in_at: string | null;
}

interface GroupRow {
  id: number;
  name: string;
}

/** The admin-driven half of telegram linking: a user who cannot manage their own
 *  «/start» deep link gets their chat id pasted in here instead. Uncontrolled and saved on
 *  blur — a controlled input would re-render the whole table on every keystroke, and a
 *  save per keystroke would PATCH a dozen half-typed ids. `key` on the value means a row
 *  reloaded from the server re-seeds the field instead of holding a stale edit. */
function TelegramCell({ user, onSave }: { user: UserRow; onSave: (v: string | null) => Promise<boolean> }) {
  const current = user.telegram_chat_id ?? "";
  return (
    <FieldInput
      key={current}
      defaultValue={current}
      dir="ltr"
      inputMode="numeric"
      placeholder="—"
      aria-label={`شناسه تلگرام ${user.display_name}`}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v === current) return;
        onSave(v || null);
      }}
      className="w-32 text-left font-mono text-text"
    />
  );
}

/** Give one person a real face.
 *
 *  Three deliberate details. The preset grid uses the same `<picture>` chain as an upload —
 *  one avatar, one set of encodings, no second code path to keep in step. "حذف عکس" exists
 *  because `Avatar` falls back to initials BY DESIGN: a missing photo is a fact about the
 *  record, so an owner who picks the wrong picture needs an undo that is not a database
 *  edit. And clearing sends `""`, which the PATCH turns into NULL — never a sentinel
 *  string, because a sentinel is a value some later query has to know about. */
function AvatarCell({
  user,
  onSave,
  onUploaded,
}: {
  user: UserRow;
  onUploaded: (avatarUrl: string) => void;
  onSave: (v: string | null) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append("file", await shrinkPhoto(file, { maxEdge: 512 }));
      form.append("user_id", String(user.id));
      const res = await sendUpload("/api/photos/avatar", form);
      const reply = await res.json().catch(() => null);
      if (!res.ok) {
        setUploadError(friendlyError(reply?.error, "عکس بارگذاری نشد؛ دوباره تلاش کنید"));
        return;
      }
      setOpen(false);
      if (typeof reply?.avatar_url === "string") onUploaded(reply.avatar_url);
    } catch {
      setUploadError("عکس بارگذاری نشد؛ دوباره تلاش کنید");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Avatar userId={user.id} name={user.display_name} src={user.avatar_url} size={34} />
      <button
        type="button"
        onClick={() => { setUploadError(null); setOpen((v) => !v); }}
        aria-expanded={open}
        aria-label={`انتخاب عکس برای ${user.display_name}`}
        className="flex min-h-11 cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-text transition-colors hover:border-accent"
      >
        <Icon name="camera" size="md" />
        انتخاب
      </button>
      {open ? (
        <div className="flex w-full flex-col gap-2 rounded-lg border border-border bg-surface p-2">
          <div className="flex flex-wrap gap-2">
            {AVATAR_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                disabled={busy}
                onClick={() => onSave(`/api/users/${user.id}/avatar?key=${p.key}`)}
                className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-border transition-colors hover:border-accent"
                title={p.label_fa}
                aria-label={`عکس ${p.label_fa} برای ${user.display_name}`}
              >
                <picture>
                  <source
                    srcSet={`/api/users/${user.id}/avatar?key=${p.key}&format=avif`}
                    type="image/avif"
                  />
                  {/* Plain <img>: these are 40px thumbnails of files this app already serves
                      in exactly the right size, so the optimiser would cost a request to
                      resize nothing. Exempted in eslint.config.mjs, not silenced inline. */}
                  <img
                    src={`/api/users/${user.id}/avatar?key=${p.key}&format=webp`}
                    alt={p.label_fa}
                    width={40}
                    height={40}
                    className="block h-10 w-10 object-cover"
                  />
                </picture>
              </button>
            ))}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label={`بارگذاری عکس برای ${user.display_name}`}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs text-text transition-colors hover:border-accent disabled:opacity-50"
            >
              <Icon name="upload" size="md" />
              {busy ? "در حال بارگذاری…" : "بارگذاری عکس"}
            </button>
            {user.avatar_url ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onSave("")}
                className="cursor-pointer rounded-md border border-border px-2 py-1 text-xs text-text-muted transition-colors hover:border-crit"
              >
                <Icon name="trash" size="md" />
                حذف عکس
              </button>
            ) : null}
      {uploadError && <p role="alert" className="w-full text-xs text-crit">{uploadError}</p>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The column headers, in order: on a phone each row is a card and these become its labels. */
const USER_HEAD = ["عکس", "نام", "نام کاربری", "نقش", "گروه", "شناسه همکار", "تلگرام", "اجازه موقعیت", "آخرین ورود", "وضعیت", "کارها"];

const EMPTY = {
  username: "",
  password: "",
  display_name: "",
  roles: ["delivery_driver"] as Role[],
  group_ids: [] as number[],
  staff_code: "",
  phone: "",
};

function groupsForRoles(roles: Role[], ids: number[]): number[] {
  if (!roles.length) return ids;
  const groupRole = groupAssignmentRole(roles);
  if (hasAllGroups(groupRole)) return [];
  return allowsMultipleGroups(groupRole) ? ids : ids.slice(0, 1);
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [roleFilter, setRoleFilter] = useState<Role | null>(null);
  const accountsTitle = useRef<HTMLHeadingElement>(null);
  const [edits, setEdits] = useState<Record<number, { roles: Role[]; group_ids: number[]; saving?: boolean }>>({});
  const visibleUsers = users?.filter((user) => roleFilter === null || user.roles.includes(roleFilter));
  const canCreate = form.roles.length > 0 && (hasAllGroups(groupAssignmentRole(form.roles)) || form.group_ids.length > 0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const undoable = useUndoableAction();
  /* The phone path: a tap flow that makes the credentials itself. The desk form below stays
     from md up, where typing a username and a password is comfortable. */
  const [addFlow, setAddFlow] = useState({ key: 0, open: false });

  const load = useCallback(async () => {
    const [uRes, gRes] = await Promise.all([fetch("/api/admin/users"), fetch("/api/admin/groups")]);
    const uData = await uRes.json();
    const gData = await gRes.json();
    setUsers(uData.users ?? []);
    setGroups(gData.groups ?? []);
    /* A company with no accounts yet (made before «مدیر اول» was part of the form) needs an owner first:
       offer the role and a strong password, so only the username is left to type. */
    if ((uData.users ?? []).length === 0) setForm((f) => (f.password || f.username ? f : { ...f, roles: ["owner"], group_ids: [], password: generatePassword(undefined, 14) }));
  }, []);

  useRunAfterMount(load);

  const createGroup = {
    label: "ساخت گروه تازه",
    field: "نام گروه",
    submit: async (name: string) => {
      const res = await fetch("/api/admin/groups", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.id) throw new Error(friendlyError(data.error, "گروه ذخیره نشد؛ دوباره تلاش کنید"));
      const id = Number(data.id);
      setGroups((current) => [...current.filter((g) => g.id !== id), { id, name }]);
      return String(id);
    },
  };

  async function send(url: string, method: string, payload: unknown): Promise<boolean> {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      setError(friendlyError(data.error, "کاربر ذخیره نشد؛ دوباره تلاش کنید"));
      return false;
    }
    setError(null);
    await load();
    return true;
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreate || busy) return;
    setBusy(true);
    try {
      const ok = await send("/api/admin/users", "POST", {
        ...form,
        staff_code: form.staff_code || null,
        phone: form.phone || null,
      });
      if (ok) setForm(EMPTY);
    } finally {
      setBusy(false);
    }
  }

  /** The account whose password is being replaced, with the text typed so far. An in-page,
   *  masked field rather than a browser prompt: a prompt shows what is typed in the clear. */
  const [resetting, setResetting] = useState<{ id: number; name: string; pw: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function resetPassword(u: { id: number; name: string }, pw: string) {
    if (!pw) return;
    if (await send(`/api/admin/users/${u.id}`, "PATCH", { password: pw })) {
      setResetting(null);
      setNotice(`رمز «${u.name}» عوض شد. نشست‌های قبلی این کاربر بی‌اعتبار شدند.`);
    }
  }

  return (
    <>
    <div className="flex flex-col gap-[var(--space-4)]">

      {error && (
        <p role="alert" className="rounded-md border border-crit/40 bg-crit/10 px-3 py-2 text-sm text-crit">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-md border border-good/40 bg-good/10 px-3 py-2 text-sm text-good">
          {notice}
        </p>
      )}

      <button data-tour="open:user_add"
        type="button"
        onClick={() => setAddFlow((f) => ({ key: f.key + 1, open: true }))}
        className="inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-md border border-accent bg-accent px-4 text-sm text-accent-ink md:hidden"
      >
        <Icon name="plus" size="md" />
        کاربر جدید
      </button>
      {addFlow.key > 0 && (
        <UserAddFlow
          key={addFlow.key}
          open={addFlow.open}
          groups={groups}
          createGroup={createGroup}
          onCreated={() => void load()}
          onClose={() => setAddFlow((f) => ({ ...f, open: false }))}
          onReopen={() => setAddFlow((f) => ({ ...f, open: true }))}
        />
      )}

      <form onSubmit={create} className="hidden rounded-lg border border-border bg-surface p-4 md:block">
        <h2 className="sechead__title mb-3">حساب تازه</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs text-text-muted">نام نمایشی<FieldInput
            value={form.display_name}
            onChange={(e) => setForm({ ...form, display_name: e.target.value })}
           
            className="text-right text-text w-full"
          /></label>
          <label className="flex flex-col gap-1 text-xs text-text-muted">نام کاربری<FieldInput
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
           
            dir="ltr"
            className="text-left font-mono text-text w-full"
          /></label>
          <PasswordInput
            label="رمز عبور"
            autoComplete="new-password"
            value={form.password}
            onChange={(password) => setForm({ ...form, password })}
            placeholder="حداقل ۸ نویسه"
            className="mb-0"
          />
          <div className="flex flex-col gap-1 text-xs text-text-muted">نقش‌ها
            <UserRoleField label="نقش‌های حساب تازه" value={form.roles} onChange={(roles) => setForm((current) => ({
              ...current, roles, group_ids: groupsForRoles(roles, current.group_ids),
            }))} />
          </div>
          {form.roles.length > 0 && <div className="flex flex-col gap-1 text-xs text-text-muted">گروه
            <UserGroupField role={groupAssignmentRole(form.roles)} label="گروه" groups={groups} create={createGroup}
              value={form.group_ids} onChange={(group_ids) => setForm((current) => ({ ...current, group_ids }))} />
          </div>}
          <label className="flex flex-col gap-1 text-xs text-text-muted">شناسه همکار<FieldInput
            value={form.staff_code}
            onChange={(e) => setForm({ ...form, staff_code: e.target.value })}
           
            dir="ltr"
            className="text-left font-mono text-text w-full"
          /></label>
        </div>
        <button
          type="submit"
          disabled={busy || !canCreate}
          className="inline-flex items-center justify-center gap-[var(--space-2)] mt-3 cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-[filter,opacity] hover:enabled:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Icon name="plus" size="md" />
          ساخت حساب
        </button>
      </form>

      {users !== null && <LeaveCard people={users.filter((u) => u.active).map((u) => ({ id: u.id, display_name: u.display_name, manager: u.roles.some((role) => MANAGE_ROLES.includes(role)) }))} />}
      {users !== null && <AssetsCard people={users.filter((u) => u.active).map((u) => ({ id: u.id, display_name: u.display_name }))} />}
      {users !== null && <HandoverCard people={users.filter((u) => u.active).map((u) => ({ id: u.id, display_name: u.display_name }))} />}

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 ref={accountsTitle} tabIndex={-1} className="sechead__title mb-3 scroll-mt-24">حساب‌ها</h2>
        {roleFilter && <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          <span role="status">{ROLE_LABEL[roleFilter]}</span>
          <Button variant="ghost" size="sm" className="touch min-h-11 text-accent" onPress={() => setRoleFilter(null)}>
            <Icon name="x" size="sm" />
            نمایش همه حساب‌ها
          </Button>
        </div>}
        {visibleUsers === undefined ? (
          <p className="text-sm text-text-muted">در حال بارگذاری…</p>
        ) : visibleUsers.length === 0 ? (
          <p className="text-sm text-text-muted">حسابی یافت نشد.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="acct-cards w-full text-right text-sm md:min-w-3xl">
              <thead>
                <tr className="border-b border-border text-xs text-text-muted">
                  <th className="p-2 font-normal">عکس</th>
                  <th className="p-2 font-normal">نام</th>
                  <th className="p-2 font-normal">نام کاربری</th>
                  <th className="p-2 font-normal">نقش</th>
                  <th className="p-2 font-normal">گروه</th>
                  <th className="p-2 font-normal">شناسه همکار</th>
                  <th className="p-2 font-normal">تلگرام</th>
                  <th className="p-2 font-normal">اجازه موقعیت</th>
                  <th className="p-2 font-normal">آخرین ورود</th>
                  <th className="p-2 font-normal">وضعیت</th>
                  <th className="p-2 font-normal">کارها</th>
                </tr>
              </thead>
              <tbody>
                {labelCells(visibleUsers.map((u) => {
                  const savedGroups = u.group_id === null ? [] : [u.group_id, ...(u.additional_group_ids ?? [])];
                  const edit = edits[u.id];
                  const selectedRoles = edit?.roles ?? u.roles;
                  const selectedGroups = edit?.group_ids ?? savedGroups;
                  const stage = (roles: Role[], group_ids: number[]) => setEdits((current) => ({ ...current, [u.id]: { roles, group_ids } }));
                  const discard = () => setEdits((current) => {
                    const next = { ...current };
                    delete next[u.id];
                    return next;
                  });
                  return (
                  <tr key={u.id} className={`border-b border-border last:border-b-0 ${u.active ? "" : "opacity-50"}`}>
                    <td className="p-2">
                      <AvatarCell
                        user={u}
                        onUploaded={(avatar_url) => setUsers((current) =>
                          current?.map((person) => person.id === u.id ? { ...person, avatar_url } : person) ?? null)}
                        onSave={(v) => send(`/api/admin/users/${u.id}`, "PATCH", { avatar_url: v ?? "" })}
                      />
                    </td>
                    <td className="p-2">
                      <FieldInput
                        key={u.display_name}
                        defaultValue={u.display_name}
                        dir="rtl"
                        placeholder="—"
                        aria-label={`نام نمایشی ${u.display_name}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v === u.display_name) return;
                          send(`/api/admin/users/${u.id}`, "PATCH", { display_name: v });
                        }}
                        className="w-32 text-right text-text"
                      />
                    </td>
                    <td className="p-2">
                      <FieldInput
                        key={u.username}
                        defaultValue={u.username}
                        dir="ltr"
                        placeholder="—"
                        aria-label={`نام کاربری ${u.username}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v === u.username) return;
                          send(`/api/admin/users/${u.id}`, "PATCH", { username: v });
                        }}
                        className="w-28 text-left font-mono text-text"
                      />
                    </td>
                    <td className="p-2">
                      {isPlatformOwner(u.role) ? (
                        <span className="text-text-muted">{ROLE_LABEL.platform_owner}</span>
                      ) : (
                        <UserRoleField label={`نقش‌های ${u.display_name}`} value={selectedRoles} disabled={edit?.saving}
                          onChange={(roles) => stage(roles, groupsForRoles(roles, selectedGroups))} />
                      )}
                    </td>
                    <td className="p-2">
                      {selectedRoles.length > 0 && <UserGroupField role={groupAssignmentRole(selectedRoles)} label={`گروه ${u.display_name}`} groups={groups}
                        create={createGroup} value={selectedGroups}
                        onChange={(ids) => { if (!edit?.saving) stage(selectedRoles, ids); }} />}
                      {edit && <div className="mt-1 flex flex-wrap gap-1">
                        <Button variant="primary" size="sm" className="touch min-h-11"
                          isDisabled={edit.saving || !edit.roles.length || (!hasAllGroups(groupAssignmentRole(edit.roles)) && !edit.group_ids.length)}
                          onPress={async () => {
                            setEdits((current) => ({ ...current, [u.id]: { ...edit, saving: true } }));
                            try {
                              if (await send(`/api/admin/users/${u.id}`, "PATCH", { roles: edit.roles, group_ids: edit.group_ids })) discard();
                              else stage(edit.roles, edit.group_ids);
                            } catch {
                              stage(edit.roles, edit.group_ids);
                              setError("کاربر ذخیره نشد؛ دوباره تلاش کنید");
                            }
                          }}>
                          <Icon name="save" size="sm" /> ذخیره
                        </Button>
                        <Button variant="ghost" size="sm" className="touch min-h-11" isDisabled={edit.saving} onPress={discard}>
                          <Icon name="x" size="sm" /> انصراف
                        </Button>
                      </div>}
                    </td>
                    <td className="p-2">
                      <FieldInput
                        key={u.staff_code ?? ""}
                        defaultValue={u.staff_code ?? ""}
                        dir="ltr"
                        placeholder="—"
                        aria-label={`شناسه همکار ${u.display_name}`}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v === (u.staff_code ?? "")) return;
                          send(`/api/admin/users/${u.id}`, "PATCH", { staff_code: v || null });
                        }}
                        className="w-24 text-left font-mono text-text"
                      />
                    </td>
                    <td className="p-2">
                      <TelegramCell
                        user={u}
                        onSave={(v) => send(`/api/admin/users/${u.id}`, "PATCH", { telegram_chat_id: v })}
                      />
                    </td>
                    {/* Unused until Phase 2, but showing it now costs nothing and makes
                        the consent state visible before anything depends on it. */}
                    <td className="p-2 font-mono text-xs text-text-muted">
                      {u.location_consent_at ? faJalaliDate(u.location_consent_at) : "—"}
                    </td>
                    <td className="p-2 font-mono text-xs text-text-muted">
                      {u.last_sign_in_at ? faJalaliDate(u.last_sign_in_at) : "—"}
                    </td>
                    <td className="p-2 text-xs">
                      <span className={u.active ? "text-good" : "text-neutral"}>
                        {u.active ? "فعال" : "غیرفعال"}
                      </span>
                    </td>
                    <td className="p-2">
                      <div className="flex gap-2 text-xs">
                        {resetting?.id === u.id ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <FieldPassword
                              label="رمز تازه"
                              autoComplete="new-password"
                              autoFocus
                              value={resetting.pw}
                              onChange={(e) => setResetting({ ...resetting, pw: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void resetPassword(resetting, resetting.pw);
                                if (e.key === "Escape") setResetting(null);
                              }}
                              placeholder="رمز تازه (حداقل ۸ نویسه)" aria-label={`رمز تازه برای ${u.display_name}`}
                              
                            />
                            <button
                              type="button"
                              onClick={() => void resetPassword(resetting, resetting.pw)}
                              className="cursor-pointer text-accent transition-colors hover:underline"
                            >
                              <Icon name="save" size="md" />
                              ذخیرهٔ رمز تازه
                            </button>
                            <button
                              type="button"
                              onClick={() => setResetting(null)}
                              className="cursor-pointer text-text-muted transition-colors hover:text-text"
                            >
                              <Icon name="x" size="md" />
                              انصراف از تغییر رمز
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => { setNotice(null); setResetting({ id: u.id, name: u.display_name, pw: "" }); }}
                            className="cursor-pointer text-text-muted transition-colors hover:text-accent"
                          >
                            <Icon name="key" size="md" />
                            تعیین رمز تازه
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (!u.active) {
                              void send(`/api/admin/users/${u.id}`, "PATCH", { active: true });
                              return;
                            }
                            /* Deactivating signs them out at once, so it says so and is held 5 s with
                               «بازگردانی ثبت» instead of a dialog. */
                            undoable.run({
                              message: `حساب «${u.display_name}» غیرفعال شد؛ نشست‌های باز او بسته می‌شود`,
                              send: async () => ((await send(`/api/admin/users/${u.id}`, "PATCH", { active: false })) ? { ok: true } : { ok: false }),
                              failure: "حساب غیرفعال نشد؛ دوباره تلاش کنید",
                            });
                          }}
                          className="cursor-pointer text-text-muted transition-colors hover:text-crit"
                        >
                          <Icon name="ban" size="md" />
                          {u.active ? "غیرفعال کردن" : "فعال کردن"}
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                }), USER_HEAD)}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-text-faint">
          با تغییر رمز، نقش، گروه یا غیرفعال کردن یک حساب، نشست‌های باز آن کاربر بلافاصله
          بی‌اعتبار می‌شوند.
        </p>
      </section>
      {users !== null && <RoleHierarchy users={users} groups={groups} onFilter={(role) => {
        setRoleFilter(role);
        accountsTitle.current?.focus();
      }} />}
    </div>    </>
  );
}
