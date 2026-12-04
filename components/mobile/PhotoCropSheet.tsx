"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, Radio, RadioGroup } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import BottomSheet from "@/components/mobile/BottomSheet";
import { CROP_ASPECTS } from "@/lib/photoCrop";
import { shrinkPhoto } from "@/lib/shrinkPhoto";

/** Frame a photo before it uploads: pick a shape (as taken, 4:3, 1:1 or 3:4), see it, and confirm. The
 *  crop is always the centre of the picture. shortcut: no dragging the frame to another spot; add pan only
 *  if people ask. «اصلی» keeps the whole picture (still made small before it is sent). */
type Aspect = (typeof CROP_ASPECTS)[number]["id"];

export default function PhotoCropSheet({ file, onDone, onCancel, initialAspect = "orig" }: {
  file: File | null; onDone: (f: File) => void; onCancel: () => void; initialAspect?: Aspect;
}) {
  const [aspect, setAspect] = useState<Aspect>(initialAspect);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const ratio = CROP_ASPECTS.find((a) => a.id === aspect)?.ratio ?? null;

  async function frame() {
    if (!file) return;
    setError(false);
    setBusy(true);
    try {
      onDone(await shrinkPhoto(file, { ratio })); // frame it and make it small enough for a slow line
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet open={file !== null} title="قاب عکس" onClose={onCancel} closeLabel="بستن قاب عکس">
      <div className="photocrop" style={{ aspectRatio: ratio ? String(ratio) : undefined }}>
        {url ? <img src={url} alt="پیش‌نمایش عکس" className="photocrop__img" /> : null}
      </div>
      {error && <p role="alert">آماده‌سازی عکس انجام نشد. دوباره تلاش کنید.</p>}
      <RadioGroup value={aspect} aria-label="شکل قاب" orientation="horizontal" className="photocrop__aspects"
        onChange={(value) => {
          const next = CROP_ASPECTS.find((item) => item.id === value);
          if (next) setAspect(next.id);
        }}>
        {CROP_ASPECTS.map((a) => (
          <Radio value={a.id} key={a.id}>
            <Radio.Content className="btn ghost touch"><Radio.Control><Radio.Indicator /></Radio.Control>{a.label}</Radio.Content>
          </Radio>
        ))}
      </RadioGroup>
      <Button variant="primary" size="lg" fullWidth isDisabled={busy} onPress={() => void frame()}>
        <Icon name="upload" size="md" />
        {busy ? "در حال آماده‌سازی…" : "بارگذاری عکس"}
      </Button>
    </BottomSheet>
  );
}
