"use client";

import Image from "next/image";
import { Button, ProgressCircle } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import { faDigits } from "@/lib/format";

/** A photo on its way up (owner, 2026-11-05): the picture itself, dimmed, with a ring that fills
 *  and «۶۰٪» in the middle; at the end a check. A failed upload turns the ring red and offers
 *  «دوباره» on the same spot, so proof of a delivery is never left sitting there unsent. */
export default function UploadTile({ src, percent, state, onRetry, onDismiss, onCancel }: {
  src: string;
  percent: number;
  state: "sending" | "done" | "failed";
  onRetry: () => void;
  onDismiss: () => void;
  onCancel?: () => void;
}) {
  const progress = Math.max(0, Math.min(100, percent));
  return (
    <div className="uploadtile" data-state={state}>
      <Image unoptimized loading="eager" width={96} height={96} src={src} alt="" />
      <span className="sr-only" role="status">
        {state === "failed" ? "بارگذاری عکس ناموفق بود" : state === "done" ? "عکس بارگذاری شد" : "در حال بارگذاری عکس"}
      </span>
      <div className="uploadtile__veil">
        {state === "failed" ? (
          <>
            <Button variant="secondary" className="uploadtile__retry touch" onPress={onRetry}>
              <Icon name="refresh" size="sm" />
              دوباره
            </Button>
            <Button variant="ghost" className="uploadtile__drop touch" aria-label="کنار گذاشتن این عکس" onPress={onDismiss}>
              <Icon name="x" size="sm" />
            </Button>
          </>
        ) : state === "done" ? (
          <Icon name="check" size="md" className="done-check" />
        ) : (
          <>
            <div className="uploadtile__ring">
              <ProgressCircle aria-label="پیشرفت بارگذاری عکس" value={progress} size="lg">
                <ProgressCircle.Track>
                  <ProgressCircle.TrackCircle />
                  <ProgressCircle.FillCircle />
                </ProgressCircle.Track>
              </ProgressCircle>
              <b aria-hidden="true">{faDigits(String(progress))}٪</b>
            </div>
            {onCancel && <Button variant="ghost" className="uploadtile__drop touch" aria-label="توقف بارگذاری عکس" onPress={onCancel}>
              <Icon name="x" size="sm" />
            </Button>}
          </>
        )}
      </div>
    </div>
  );
}
