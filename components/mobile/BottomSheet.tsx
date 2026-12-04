"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Drawer } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import WidgetBoundary from "@/components/WidgetBoundary";
import { playSound } from "@/lib/sound";
import { useBackToClose } from "@/lib/useBackToClose";
import { haptic } from "@/lib/haptics";
import { TAP_PX } from "@/lib/sheetStops";

/** Grow from the handle or header. HeroUI still handles pulls down to dismiss. */
function usePullUp(onGrow: () => void) {
  const latest = useRef(onGrow);
  useEffect(() => { latest.current = onGrow; });
  const lastPull = useRef(0);
  const ref = useCallback((handle: HTMLDivElement | null) => {
    const dialog = handle?.closest<HTMLElement>("[data-slot='drawer-dialog']");
    if (!dialog) return;
    let from: number | null = null;
    const down = (e: PointerEvent) => {
      const target = e.target as Element;
      from = null;
      lastPull.current = 0;
      if (e.button !== 0 || !target.closest("[data-slot='drawer-handle'], [data-slot='drawer-header']")) return;
      if (target.closest("input, textarea, button, [role='button'], select, a")) return;
      from = e.clientY;
    };
    const move = (e: PointerEvent) => {
      if (from === null) return;
      const pull = from - e.clientY;
      if (pull <= 0 && lastPull.current <= TAP_PX) return;
      e.stopPropagation();
      if (pull > TAP_PX && lastPull.current <= TAP_PX) {
        if (!dialog.hasPointerCapture(e.pointerId)) dialog.setPointerCapture(e.pointerId);
        latest.current();
      }
      lastPull.current = Math.max(lastPull.current, pull);
    };
    const up = () => { from = null; };
    dialog.addEventListener("pointerdown", down);
    dialog.addEventListener("pointermove", move);
    dialog.addEventListener("pointerup", up);
    dialog.addEventListener("pointercancel", up);
    return () => {
      dialog.removeEventListener("pointerdown", down);
      dialog.removeEventListener("pointermove", move);
      dialog.removeEventListener("pointerup", up);
      dialog.removeEventListener("pointercancel", up);
    };
  }, []);
  return [ref, lastPull] as const;
}

function useSheetViewport(open: boolean) {
  const [viewport, setViewport] = useState({ top: 0, height: 0 });
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const visual = window.visualViewport;
    if (!open || !visual) return;
    const update = () => {
      const top = visual.scale === 1 ? visual.offsetTop : 0;
      setViewport((previous) => previous.top === top && previous.height === visual.height ? previous : { top, height: visual.height });
    };
    update();
    visual.addEventListener("scroll", update);
    visual.addEventListener("resize", update);
    return () => {
      visual.removeEventListener("scroll", update);
      visual.removeEventListener("resize", update);
    };
  }, [open]);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const field = document.activeElement;
    if (!open || !body || !field?.matches("input, textarea, [contenteditable='true']") || !body.contains(field)) return;
    const visible = body.getBoundingClientRect();
    const input = field.getBoundingClientRect();
    const action = body.querySelector(".tf-go, .sheet-save");
    const actionTop = action && (field.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING)
      ? action.getBoundingClientRect().top : visible.bottom;
    const bottom = Math.min(visible.bottom, actionTop);
    if (input.bottom > bottom) body.scrollTop += input.bottom - bottom + 8;
    else if (input.top < visible.top) body.scrollTop -= visible.top - input.top + 8;
  }, [open, viewport]);
  return { bodyRef, viewportTop: viewport.top };
}

export default function BottomSheet({
  open,
  title,
  subtitle,
  onClose,
  closeLabel,
  bodyClassName = "tapflow",
  live = false,
  scrollKey,
  wide = false,
  dirty = false,
  expandable = false,
  children,
}: {
  open: boolean;
  title: ReactNode;
  /** One line under the title: a customer's place, a flow's subject. */
  subtitle?: ReactNode;
  onClose: () => void;
  /** Says what closes: «بستن فیلترها», never a bare «بستن» (docs/copy-audit). */
  closeLabel: string;
  bodyClassName?: string;
  /** For a body whose content replaces itself (a tap flow's next question). */
  live?: boolean;
  scrollKey?: string;
  /** Room for a map: the sheet widens past the 640 px column on a large screen. */
  wide?: boolean;
  /** The body holds input that closing would throw away: closing asks first, and drag-down
   *  and a backdrop tap stop closing until it is saved or discarded. */
  dirty?: boolean;
  /** A long list: open at half height, full height on demand. */
  expandable?: boolean;
  children: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Reset with each opening, during render rather than in an effect, so a sheet never reopens
  // still asking or still expanded from last time.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setAsking(false); setExpanded(false); }
  }

  useEffect(() => { if (open) haptic("light"); }, [open]);
  const { bodyRef, viewportTop } = useSheetViewport(open);
  useLayoutEffect(() => {
    if (scrollKey !== undefined && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [bodyRef, scrollKey]);

  /** Every way of closing comes through here. false = stayed open to ask about unsaved input. */
  const requestClose = (): boolean => {
    if (dirty && !asking) {
      setAsking(true);
      haptic("selection");
      return false;
    }
    onClose();
    return true;
  };
  useBackToClose(open, requestClose);

  // Pull the handle or header up to expand, or tap the handle to toggle (usePullUp).
  const grow = () => { if (expanded) return; setExpanded(true); haptic("selection"); playSound("sheet.full"); };
  const toggle = () => { if (expanded) { setExpanded(false); haptic("selection"); playSound("sheet.snap"); } else grow(); };
  const [pullRef, lastPull] = usePullUp(grow);

  const dialogClass = [
    "flow-drawer__dialog",
    wide ? "flow-drawer__dialog--wide" : "",
    expanded ? "flow-drawer__dialog--full" : expandable ? "flow-drawer__dialog--half" : "",
  ].filter(Boolean).join(" ");

  // Sounds on a change only: a sheet that mounts already open (or closed) says nothing.
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    playSound(open ? "sheet.open" : "sheet.close");
  }, [open]);
  // Callers open the sheet themselves. The backdrop can control the dialog directly.
  return (
    <Drawer.Backdrop
      isOpen={open}
      onOpenChange={(isOpen) => { if (!isOpen) requestClose(); }}
      variant="blur"
      className="flow-drawer__backdrop"
      style={{ top: viewportTop }}
      isDismissable={!dirty}
    >
      <Drawer.Content placement="bottom" className="flow-drawer">
        <Drawer.Dialog className={dialogClass}>
          <Drawer.Handle
            ref={pullRef}
            className={expandable ? "flow-drawer__grip" : undefined}
            onPointerUp={expandable ? () => { if (lastPull.current <= TAP_PX) toggle(); } : undefined}
          />
          <Drawer.Header className="flow-drawer__header">
            <Drawer.Heading>{title}</Drawer.Heading>
            {subtitle ? <p className="flow-drawer__sub">{subtitle}</p> : null}
            <Button slot="close" variant="tertiary" size="sm" className="flow-drawer__close" aria-label={closeLabel}>
              <Icon name="x" size="sm" />
              <span>{closeLabel}</span>
            </Button>
          </Drawer.Header>
          <Drawer.Body
            ref={bodyRef}
            className={bodyClassName}
            aria-live={live ? "polite" : undefined}
            onScroll={expandable && !expanded ? (e) => { if (e.currentTarget.scrollTop > 24) setExpanded(true); } : undefined}
          >
            <WidgetBoundary label="محتوای این برگه">{children}</WidgetBoundary>
          </Drawer.Body>
          {asking ? (
            <div className="flow-drawer__discard" role="alert">
              <p>تغییرهای ذخیره‌نشده از دست می‌روند.</p>
              <Button variant="secondary" onPress={() => setAsking(false)}>
                <Icon name="edit" size="sm" />
                ادامهٔ ویرایش
              </Button>
              <Button variant="danger" onPress={() => { setAsking(false); onClose(); }}>
                <Icon name="trash" size="sm" />
                دور ریختن تغییرها
              </Button>
            </div>
          ) : null}
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
