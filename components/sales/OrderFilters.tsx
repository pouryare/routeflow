"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import FilterChips from "@/components/mobile/FilterChips";
import SearchDateToolbar from "@/components/SearchDateToolbar";
import { DAY_CHOICES, STATUS_GROUPS } from "@/lib/orderListFilter";
import { PAYMENT_STATUS_LABEL } from "@/lib/orderStateMachine";
import SavedViewsBar from "@/components/sales/SavedViewsBar";
import type { SavedView } from "@/lib/repo/savedViews";
import { isIsoDay } from "@/lib/inputChecks";

/** FB1: search box and filter chips of the orders list. Every choice is kept in the address (?q=&status=&payment=&rep=&day=),
 *  so the page reads the list again and a filtered view can be shared. Pasting many order numbers or phones into the box finds all of them. */
export default function OrderFilters({ reps, views }: { reps: string[]; views: SavedView[] }) {
  const router = useRouter();
  const path = usePathname();
  const search = useSearchParams();
  const day = (key: "from" | "to") => {
    const value = search.get(key);
    return isIsoDay(value) ? value.slice(0, 10) : "";
  };
  const query = { q: (search.get("q") ?? "").slice(0, 400), from: day("from"), to: day("to") };

  const go = (values: Record<string, string>) => {
    const q = new URLSearchParams(search.toString());
    q.delete("page");
    q.delete("limit");
    for (const [key, value] of Object.entries(values)) {
      if (value) q.set(key, value);
      else q.delete(key);
    }
    router.replace(q.size ? `${path}?${q}` : path);
  };
  const single = (id: string, label: string, options: { id: string; label: string }[], sheet = false) => ({
    id, label, mode: "single" as const, sheet, options,
    value: search.get(id) ?? "",
    onChange: (v: string | string[]) => go(id === "day" ? { day: v as string, from: "", to: "" } : { [id]: v as string }),
  });

  return (
    <div className="flex flex-col gap-[var(--space-2)] pb-3" data-tour="orders-filters">
      <SearchDateToolbar key={JSON.stringify(query)} query={query} maxLength={400} label="جستجوی سفارش"
        placeholder="شمارهٔ سفارش، نام یا تلفن"
        onApply={(draft) => go({ ...draft, day: draft.from || draft.to ? "" : search.get("day") ?? "" })} />
      <FilterChips
        groups={[
          single("status", "وضعیت", STATUS_GROUPS.map((g) => ({ id: g.id, label: g.label }))),
          single("day", "روز", DAY_CHOICES.map((d) => ({ id: d.id, label: d.label }))),
          single("payment", "پرداخت", Object.entries(PAYMENT_STATUS_LABEL).map(([id, label]) => ({ id, label })), true),
          ...(reps.length > 1 ? [single("rep", "فروشنده", reps.map((r) => ({ id: r, label: r })), true)] : []),
        ]}
      />
      <SavedViewsBar views={views} />
    </div>
  );
}
