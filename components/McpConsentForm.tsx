"use client";

import { useState, type FormEvent } from "react";
import { Icon } from "@/components/meridian/Icon";

export default function McpConsentForm({ fields }: { fields: [string, string][] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    const form = new URLSearchParams();
    for (const [name, value] of data) {
      if (typeof value === "string") form.append(name, value);
    }
    setError(false);
    setBusy(true);
    try {
      const response = await fetch("/api/mcp/oauth/consent", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: form,
      });
      const result = await response.json();
      if (!response.ok || typeof result.redirectTo !== "string") throw new Error("Consent failed");
      // A document navigation can return to the client under the app's same-origin form policy.
      window.location.assign(result.redirectTo);
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  return <form method="post" action="/api/mcp/oauth/consent" onSubmit={submit} className="flex flex-wrap gap-2">
    {fields.map(([key,value]) => <input key={key} type="hidden" name={key} value={value} />)}
    <button name="decision" value="approve" type="submit" className="btn primary touch" disabled={busy}><Icon name="check" /> تأیید اتصال MCP</button>
    <button name="decision" value="deny" type="submit" className="btn touch" disabled={busy}><Icon name="x" /> رد اتصال MCP</button>
    {error && <p role="alert" className="w-full">تأیید اتصال انجام نشد. دوباره تلاش کنید.</p>}
  </form>;
}
