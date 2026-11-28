"use client";

import { Button } from "@heroui/react";
import CardTable from "@/components/CardTable";
import { FieldInput } from "@/components/FieldInput";
import ToggleSwitch from "@/components/ToggleSwitch";

import { useCallback, useMemo, useRef, useState } from "react";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import { useToast } from "@/components/ToastProvider";
import { usePushSubscription } from "./usePushSubscription";
import CheckField from "@/components/CheckField";

type Channel = "push" | "telegram";

interface ChannelState {
  enabled: boolean;
  quiet_start: string | null;
  quiet_end: string | null;
  critical_breaks_quiet: boolean;
  connected: boolean;
  configured: boolean;
}

interface MatrixRow {
  code: string;
  name_fa: string;
  category: string;
  default_push: number;
  default_telegram: number;
  push: boolean;
  telegram: boolean;
}

export interface PrefsMatrix {
  channels: Record<Channel, ChannelState>;
  types: MatrixRow[];
}

const CHANNELS = ["push", "telegram"] as const;

const CHANNEL_LABEL: Record<Channel, string> = { push: "اعلان مرورگر", telegram: "تلگرام" };

/** Catalogue categories, in the order the settings screen shows them. An unknown category
 *  falls back to its own code so a new catalogue row is never silently dropped. */
const CATEGORY_LABEL: Record<string, string> = {
  task: "کارها",
  order: "سفارش‌ها",
  delivery: "تحویل",
  finance: "مالی",
  customer: "مشتریان",
};
const CATEGORY_ORDER = ["task", "order", "delivery", "finance", "customer"];

export default function NotificationSettings({ initial }: { initial: PrefsMatrix }) {
  const [channels, setChannels] = useState(initial.channels);
  const [types, setTypes] = useState(initial.types);
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(new Set<string>());
  const [saving, setSaving] = useState<ReadonlySet<string>>(() => new Set());
  const [quietDrafts, setQuietDrafts] = useState<Partial<Record<Channel, { start: string; end: string }>>>({});
  const trackSave = useCallback(async (key: string, task: () => Promise<boolean>) => {
    if (pending.current.has(key)) return false;
    pending.current.add(key);
    setSaving(new Set(pending.current));
    try {
      return await task();
    } finally {
      pending.current.delete(key);
      setSaving(new Set(pending.current));
    }
  }, []);
  const toast = useToast();
  const push = usePushSubscription();

  /** Every write goes through here: optimistic state is already applied by the caller, so
   *  a non-ok response hands back `false` and the caller reverts. The server's Persian
   *  message is surfaced verbatim — it is the one that knows *why*. */
  const send = useCallback(
    async (url: string, method: string, body: unknown): Promise<boolean> => {
      try {
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (!res.ok || !json?.ok) {
          toast(friendlyError(json?.error, "تنظیمات اعلان ذخیره نشد؛ دوباره تلاش کنید"), "error");
          return false;
        }
        return true;
      } catch {
        toast("اتصال برقرار نشد. اینترنت را بررسی کنید و دوباره تلاش کنید.", "error");
        return false;
      }
    },
    [toast]
  );

  const patchChannel = (channel: Channel, patch: Partial<ChannelState>) =>
    trackSave(channel, async () => {
      const before = Object.fromEntries(Object.keys(patch).map((key) => [key, channels[channel][key as keyof ChannelState]]));
      setChannels((current) => ({ ...current, [channel]: { ...current[channel], ...patch } }));
      const ok = await send("/api/notifications/channels", "PUT", { channel, ...patch });
      if (!ok) setChannels((current) => ({ ...current, [channel]: { ...current[channel], ...before } }));
      return ok;
    });

  async function saveQuietHours(channel: Channel) {
    const draft = quietDrafts[channel];
    if (!draft) return;
    if (await patchChannel(channel, { quiet_start: draft.start || null, quiet_end: draft.end || null })) {
      setQuietDrafts((current) => ({ ...current, [channel]: undefined }));
    }
  }

  const togglePref = (code: string, channel: Channel, next: boolean) =>
    trackSave(`${code}:${channel}`, async () => {
      setTypes((rows) => rows.map((row) => row.code === code ? { ...row, [channel]: next } : row));
      const ok = await send("/api/notifications/prefs", "PUT", { type_code: code, channel, enabled: next });
      if (!ok) setTypes((rows) => rows.map((row) => row.code === code ? { ...row, [channel]: !next } : row));
      return ok;
    });

  async function connectTelegram() {
    setBusy("tg-connect");
    try {
      const res = await fetch("/api/notifications/telegram-link", { method: "POST" });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
      if (!res.ok || !json?.ok || !json.url) {
        toast(friendlyError(json?.error, "لینک اتصال تلگرام ساخته نشد؛ دوباره تلاش کنید"), "error");
        return;
      }
      // A new tab, not a redirect: the user comes back to a screen that still holds their
      // unsaved scroll position, and the bot confirms the link in telegram itself.
      window.open(json.url, "_blank", "noopener,noreferrer");
      toast("در تلگرام دکمهٔ «شروع» را بزنید، سپس این صفحه را تازه کنید.", "info");
    } finally {
      setBusy(null);
    }
  }

  async function disconnectTelegram() {
    setBusy("tg-disconnect");
    const ok = await send("/api/notifications/telegram-link", "DELETE", {});
    if (ok) {
      setChannels((c) => ({ ...c, telegram: { ...c.telegram, connected: false } }));
      toast("اتصال تلگرام قطع شد", "info");
    }
    setBusy(null);
  }

  async function connectPush() {
    setBusy("push-connect");
    const ok = await push.enable();
    if (ok) {
      setChannels((c) => ({ ...c, push: { ...c.push, connected: true } }));
      toast("این دستگاه متصل شد", "success");
    } else if (push.state === "denied") {
      toast("دسترسی اعلان مسدود شده — از تنظیمات مرورگر فعال کنید", "error");
    } else {
      toast("این دستگاه متصل نشد؛ دوباره تلاش کنید", "error");
    }
    setBusy(null);
  }

  async function disconnectPush() {
    setBusy("push-disconnect");
    const ok = await push.disable();
    if (ok) {
      setChannels((c) => ({ ...c, push: { ...c.push, connected: false } }));
      toast("اتصال این دستگاه قطع شد", "info");
    } else {
      toast("اتصال این دستگاه قطع نشد؛ دوباره تلاش کنید", "error");
    }
    setBusy(null);
  }

  async function sendTest(channel: Channel) {
    setBusy(`test-${channel}`);
    try {
      const res = await fetch("/api/notifications/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        result?: { status?: string };
      } | null;
      if (!res.ok || !json?.ok) {
        toast(friendlyError(json?.error, "پیام آزمایشی ارسال نشد؛ دوباره تلاش کنید"), "error");
        return;
      }
      // `result` is the caller's OWN row, read back off its flush stamp — never the
      // org-wide counters, which would let a coworker's delivery read as a success here.
      if (json.result?.status === "sent") toast("پیام آزمایشی ارسال شد", "success");
      else if (json.result?.status === "held") toast("در ساعات سکوت نگه داشته شد", "info");
      else toast("پیام آزمایشی ارسال نشد؛ دوباره تلاش کنید", "error");
    } finally {
      setBusy(null);
    }
  }

  const grouped = useMemo(() => {
    const by = new Map<string, MatrixRow[]>();
    for (const t of types) {
      const list = by.get(t.category);
      if (list) list.push(t);
      else by.set(t.category, [t]);
    }
    const known = CATEGORY_ORDER.filter((c) => by.has(c));
    const rest = [...by.keys()].filter((c) => !CATEGORY_ORDER.includes(c)).sort();
    return [...known, ...rest].map((c) => [c, by.get(c) as MatrixRow[]] as const);
  }, [types]);

  return (
    <div dir="rtl" className="flex flex-col gap-5">
      {CHANNELS.map((ch) => {
        const s = channels[ch];
        const off = !s.configured;
        const channelSaving = saving.has(ch);
        const draft = quietDrafts[ch] ?? { start: s.quiet_start ?? "", end: s.quiet_end ?? "" };
        const changed = draft.start !== (s.quiet_start ?? "") || draft.end !== (s.quiet_end ?? "");
        const editQuiet = (field: "start" | "end", value: string) => {
          setQuietDrafts((current) => ({ ...current, [ch]: { ...draft, ...current[ch], [field]: value } }));
        };
        return (
          <section key={ch} className="card p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="sechead__title">{CHANNEL_LABEL[ch]}</h2>
                <p className="mt-0.5 text-[length:var(--text-xs)] text-text-faint">
                  {off ? "در دسترس نیست" : s.connected ? "متصل" : "متصل نیست"}
                </p>
              </div>
              <ToggleSwitch
                on={s.enabled}
                disabled={off || channelSaving}
                label={`${CHANNEL_LABEL[ch]} — کلید اصلی`}
                onChange={() => patchChannel(ch, { enabled: !s.enabled })}
              />
            </div>

            <div className="flex flex-wrap items-end gap-3 border-t border-border pt-3">
              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--text-xs)] text-text-muted">شروع سکوت</span>
                <FieldInput
                  type="time"
                  value={draft.start}
                  disabled={off || channelSaving}
                  onChange={(event) => editQuiet("start", event.target.value)}
                  className="text-[length:var(--text-sm)] text-text"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[length:var(--text-xs)] text-text-muted">پایان سکوت</span>
                <FieldInput
                  type="time"
                  value={draft.end}
                  disabled={off || channelSaving}
                  onChange={(event) => editQuiet("end", event.target.value)}
                  className="text-[length:var(--text-sm)] text-text"
                />
              </label>
              <Button variant="secondary" className="touch" isDisabled={off || channelSaving || !changed}
                onPress={() => void saveQuietHours(ch)}>
                <Icon name="check" size="sm" /> ذخیره ساعات سکوت
              </Button>
              <CheckField
                checked={s.critical_breaks_quiet}
                disabled={off || channelSaving}
                onChange={() => patchChannel(ch, { critical_breaks_quiet: !s.critical_breaks_quiet })}
              >
                <span className="text-[length:var(--text-xs)] text-text-muted">
                  اجازه بده هشدارهای بحرانی ساعات سکوت را بشکنند
                </span>
              </CheckField>
            </div>

            <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
              {ch === "push" ? (
                push.state === "unsupported" ? (
                  <p className="text-[length:var(--text-xs)] text-text-faint">مرورگر شما از اعلان‌ها پشتیبانی نمی‌کند.</p>
                ) : (
                  <button
                    type="button"
                    className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost"
                    disabled={off || busy !== null || push.state === "busy"}
                    onClick={push.state === "on" ? disconnectPush : connectPush}
                  >
                    <Icon name={push.state === "on" ? "unlink" : "link"} size="md" />
                    {push.state === "on" ? "قطع اتصال این دستگاه" : "این دستگاه را متصل کن"}
                  </button>
                )
              ) : (
                <>
                  <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" disabled={off || busy !== null} onClick={connectTelegram}>
                    <Icon name="link" size="md" />
                    اتصال تلگرام
                  </button>
                  {s.connected && (
                    <button
                      type="button"
                      className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost"
                      disabled={busy !== null}
                      onClick={disconnectTelegram}
                    >
                      <Icon name="unlink" size="md" />
                      قطع اتصال
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost"
                disabled={off || !s.connected || busy !== null}
                onClick={() => sendTest(ch)}
              >
                <Icon name="send" size="md" />
                ارسال پیام آزمایشی
              </button>
            </div>
          </section>
        );
      })}

      <section className="card p-4">
        <h2 className="sechead__title mb-1">کدام اعلان‌ها بلند باشند</h2>
        <p className="mb-3 text-[length:var(--text-xs)] text-text-faint">
          خاموش‌کردن یک ردیف فقط جلوی اعلان بلند را می‌گیرد؛ همه‌چیز همچنان در زنگولهٔ بالای صفحه می‌آید.
        </p>

        {grouped.map(([category, rows]) => (
          <div key={category} className="mb-4 last:mb-0">
            <h3 className="sechead__title sechead__title--minor mb-2">
              {CATEGORY_LABEL[category] ?? category}
            </h3>
            <CardTable className="notification-matrix w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className="py-2 text-start">نوع اعلان</th>
                  {CHANNELS.map((channel) => <th key={channel} scope="col" className="py-2 text-start">{CHANNEL_LABEL[channel]}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const isDefault = row.push === (row.default_push === 1) && row.telegram === (row.default_telegram === 1);
                  return (
                    <tr key={row.code} className="border-t border-border">
                      <th scope="row" className="py-2 text-start font-medium">
                        {row.name_fa}
                        {isDefault && <span className="ms-2 text-xs font-normal text-text-muted">پیش‌فرض</span>}
                      </th>
                      {CHANNELS.map((channel) => (
                        <td key={channel} className="py-1">
                          <ToggleSwitch on={row[channel]}
                            disabled={!channels[channel].configured || saving.has(`${row.code}:${channel}`)}
                            label={`${row.name_fa} — ${CHANNEL_LABEL[channel]}`}
                            onChange={() => void togglePref(row.code, channel, !row[channel])}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </CardTable>
          </div>
        ))}
      </section>
    </div>
  );
}
