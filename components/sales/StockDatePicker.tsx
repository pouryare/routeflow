"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import DateReel from "@/components/mobile/DateReel";
import { Icon } from "@/components/meridian/Icon";

/** Changing a drum edits the draft. Only applying it reloads stock. */
export default function StockDatePicker({ value }: { value: string }) {
  return <StockDateDraft key={value} value={value} />;
}

function StockDateDraft({ value }: { value: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState(value);

  return (
    <div className="grid justify-items-start gap-2">
      <DateReel value={value} onChange={setDraft} />
      <Button variant="primary" className="touch" isDisabled={draft === value}
        onPress={() => router.replace(`/operations/stock/on-date?date=${encodeURIComponent(draft)}`)}>
        <Icon name="check" size="sm" />
        نمایش موجودی این تاریخ
      </Button>
    </div>
  );
}
