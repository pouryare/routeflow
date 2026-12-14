"use client";

import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import Link from "next/link";
import CustomerBento, { useCustomerSummary } from "./CustomerBento";
import BottomSheet from "@/components/mobile/BottomSheet";
import { faDigits } from "@/lib/format";
import { useSession } from "@/lib/useSession";
import { actionsFor } from "@/lib/actionList";
import { useIsNarrow } from "@/lib/useIsNarrow";
import { useEffect, useRef } from "react";
import type { Role } from "@/lib/roles";

/** پنجرهٔ مشتری — the artifact's bottom bento sheet.
 *
 *  One component for both surfaces: the sales pockets open it, and so does the map. The
 *  alternative was a second copy on the map, which is how the map ended up with a
 *  customer panel that had drifted from the design in the first place.
 *
 *  Figures are fetched on open rather than shipped with the page: the orders list renders
 *  a hundred cards, and pre-loading a ninety-day summary for each would be a hundred
 *  aggregate queries for the one the reader might tap.
 */
export default function CustomerSheet({
  customerId,
  fallbackName,
  onClose,
  placement,
  onFollowUp,
}: {
  /** null closes the sheet. */
  customerId: number | null;
  /** Shown while the figures are still in flight, so the sheet opens with a title. */
  fallbackName?: string;
  onClose: () => void;
  placement?: "crm";
  onFollowUp?: (id: number) => void;
}) {
  const data = useCustomerSummary(customerId);
  const { role } = useSession();
  const narrow = useIsNarrow();
  const inline = placement === "crm" && !narrow;
  const heading = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!inline || customerId === null) return;
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    heading.current?.focus({ preventScroll: true });
    return () => { previousFocus.current?.focus({ preventScroll: true }); };
  }, [inline, customerId]);
  // T14: the buttons come from the shared action list, so a role never sees one that leads to a page it cannot open.
  const actions = role ? actionsFor(role as Role, "customer-record") : [];
  const button = (a: (typeof actions)[number], id: number) => (
    <Link key={a.id} className={`btn ${a.primary ? "solid" : "ghost"}`} style={{ minHeight: 44 }} href={a.href!([id])}><Icon name={a.icon} size="md" />{a.label}</Link>
  );

  const title = data?.business_name ?? fallbackName ?? "مشتری";
  const subtitle = [data?.where, data?.district_code && faDigits(data.district_code), data?.status,
    data?.salesperson && `فروشنده: ${data.salesperson}`].filter(Boolean).join(" · ");
  const body = <>
    <CustomerBento data={data} compact={inline} />
    {customerId !== null && <div className="flex flex-wrap gap-2 px-4 py-3">
      {actions.map((action) => button(action, customerId))}
      {onFollowUp && <button type="button" className="btn ghost touch" onClick={() => onFollowUp(customerId)}>
        <Icon name="calendar" size="sm" /> زمان‌بندی پیگیری
      </button>}
    </div>}
  </>;
  if (inline) {
    return customerId === null ? null : (
      <aside className="crm-customer-panel card" aria-labelledby="crm-selected-customer"
        onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
        <header>
          <div ref={heading} tabIndex={-1} className="min-w-0 break-words">
            <SectionHead id="crm-selected-customer" title={title} sub={subtitle || undefined} />
          </div>
          <button type="button" className="btn ghost touch" aria-label="بستن مشخصات" onClick={onClose}>
            <Icon name="x" size="md" />
          </button>
        </header>
        {body}
      </aside>
    );
  }
  return (
    <BottomSheet expandable open={customerId !== null} title={title}
      subtitle={subtitle || (data ? undefined : "در حال خواندن…")} onClose={onClose}
      closeLabel="بستن مشخصات" bodyClassName="customer-sheet">
      {body}
    </BottomSheet>
  );
}
