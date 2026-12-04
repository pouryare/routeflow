"use client";

import { Button, Radio, RadioGroup } from "@heroui/react";
import { MAX_STARS } from "@/lib/leadScore";
import { faNum } from "@/lib/format";
import { Icon } from "@/components/meridian/Icon";
import { burst } from "@/lib/burst";
import { buzz } from "@/lib/haptic";
import { useRef } from "react";

export default function StarRating({
  value,
  onChange,
  label,
  disabled = false,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
  label: string;
  disabled?: boolean;
}) {
  const lastStar = useRef<HTMLSpanElement>(null);

  if (disabled) {
    return (
      <span role="img" className="inline-flex items-center gap-1"
        aria-label={value === null ? `${label}، بدون امتیاز` : `${label}، ${faNum(value)} از ${faNum(MAX_STARS)}`}>
        {Array.from({ length: MAX_STARS }, (_, index) => (
          <Icon key={index} name="star" size="sm" filled={value !== null && index + 1 <= value}
            className={value !== null && index + 1 <= value ? "text-warn" : "text-text-faint"} />
        ))}
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      <RadioGroup aria-label={label} orientation="horizontal" value={value === null ? "" : String(value)}
        className="flex gap-0"
        onChange={(selected) => {
          const score = Number(selected);
          if (score === MAX_STARS && lastStar.current) burst(lastStar.current);
          else buzz(8);
          onChange(score);
        }}>
        {Array.from({ length: MAX_STARS }, (_, index) => {
          const star = index + 1;
          const filled = value !== null && star <= value;
          return (
            <Radio key={star} value={String(star)} aria-label={`${label}، ${faNum(star)} از ${faNum(MAX_STARS)}`}
              className="star-choice">
              <Radio.Content className={`touch flex min-h-11 min-w-11 items-center justify-center ${filled ? "text-warn" : "text-text-faint"}`}>
                <span className={`burst star ${filled ? "text-warn" : "text-text-faint"}`}
                  style={{ "--star-i": index } as React.CSSProperties} ref={star === MAX_STARS ? lastStar : undefined} aria-hidden="true">
                  <Icon name="star" size="sm" filled={filled} />
                </span>
              </Radio.Content>
            </Radio>
          );
        })}
      </RadioGroup>
      <Button variant="ghost" className="touch" isDisabled={value === null} onPress={() => onChange(null)}
        aria-label={`پاک کردن امتیاز ${label}`}>
        <Icon name="x" size="sm" /> پاک کردن
      </Button>
    </div>
  );
}
