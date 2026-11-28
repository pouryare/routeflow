"use client";

import { useId, useRef, type ReactNode } from "react";
import { motionAllowed, returnPoint, revealFrames, type PhotoOrigin } from "@/lib/pressReveal";
import Lightbox, { type ControllerRef } from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import { useBackToClose } from "@/lib/useBackToClose";

export type LightboxPhoto = { id: number; caption?: string | null };

/** The photo viewer (yet-another-react-lightbox, docs/roadmap.md §10): swipe down or tap the
 *  backdrop to close, pinch or double-tap to zoom (receipts and cheques are read here), swipe
 *  between photos. The phone's back button closes it like a sheet. Loaded through next/dynamic
 *  by its callers, so its code arrives with the first photo opened, not with the page. */
export default function PhotoLightbox<P extends LightboxPhoto>({ photos, index, onClose, origin = null, actions, srcOf = (id) => `/api/photos/${id}/file?format=webp` }: {
  photos: P[];
  origin?: PhotoOrigin;
  /** The photo shown, or -1 when closed. */
  index: number;
  onClose: () => void;
  /** The row under the photo: copy link, delete. */
  actions?: (photo: P) => ReactNode;
  /** Where a photo's bytes are served from; lesson and product pictures have their own route. */
  srcOf?: (id: number) => string;
}) {
  const open = index >= 0;
  const id = useId();
  const controller = useRef<ControllerRef>(null);
  const animation = useRef<Animation | undefined>(undefined);
  const back = useRef(false);
  useBackToClose(open, () => {
    back.current = true;
    if (controller.current) controller.current.close();
    else onClose();
  });

  function animate(closing: boolean) {
    animation.current?.cancel();
    const root = document.getElementById(id);
    const point = closing ? returnPoint(origin) : origin?.point ?? null;
    if (root && motionAllowed()) {
      // The viewer supplies its own fade when there is no thumbnail to return to.
      if (point && !back.current) {
        animation.current = root.animate(
          revealFrames(point, root.getBoundingClientRect(), closing),
          { duration: 220, easing: closing ? "ease-in" : "ease-out" },
        );
      }
    }
    back.current = false;
  }
  const slides = photos.map((p) => ({ src: srcOf(p.id), alt: p.caption ?? "" }));
  return (
    <Lightbox
      open={open}
      index={Math.max(index, 0)}
      close={onClose}
      slides={slides}
      plugins={[Zoom]}
      className="scrim photo-lightbox"
      // Drawn in the .meridian root, like the sheets, so the theme tokens reach its buttons.
      portal={{ root: () => document.querySelector(".meridian"), container: { id } }}
      on={{ entering: () => animate(false), exiting: () => animate(true) }}
      carousel={{ finite: true }}
      // See-through, so the blur every overlay shares (.scrim) shows the page behind.
      styles={{ container: { backgroundColor: "rgba(0, 0, 0, .8)" } }}
      animation={{ fade: motionAllowed() ? 220 : 0, swipe: motionAllowed() ? 300 : 0 }}
      controller={{ ref: controller, closeOnPullDown: true, closeOnBackdropClick: true }}
      labels={{
        Previous: "عکس قبلی", Next: "عکس بعدی", Close: "بستن عکس", Lightbox: "نمایش عکس",
        "Photo gallery": "عکس‌ها", Slide: "عکس", Carousel: "عکس‌ها", "{index} of {total}": "{index} از {total}",
        "Zoom in": "بزرگ‌نمایی", "Zoom out": "کوچک‌نمایی",
      }}
      render={actions ? { slideFooter: ({ slide }) => {
        const photo = photos[slides.findIndex((s) => s.src === (slide as { src?: string }).src)];
        return photo ? <div dir="rtl" className="photo-lightbox__actions">{actions(photo)}</div> : null;
      } } : undefined}
    />
  );
}
