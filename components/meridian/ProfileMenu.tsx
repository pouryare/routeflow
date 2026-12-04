"use client";

import SyncRow from "@/components/meridian/SyncRow";
import { Icon } from "@/components/meridian/Icon";
import { useState } from "react";
import { Button, Popover } from "@heroui/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SkinToggle from "@/components/meridian/SkinToggle";
import FontPicker from "@/components/FontPicker";
import ContrastToggle from "@/components/ContrastToggle";
import PrelineColorPicker from "@/components/PrelineColorPicker";
import Avatar from "@/components/meridian/Avatar";
import { useTutorials } from "@/components/tutorials/TutorialProvider";
import { TUTORIALS } from "@/lib/tutorials/catalog";
import { firstSteps } from "@/lib/tutorials/engine";
import type { AccountLink } from "@/lib/accountLinks";
import ReportProblem from "@/components/ReportProblem";
import { invalidatePrefs } from "@/lib/prefsOnce";

/** The one control at the end of the top bar: the viewer's avatar, opening a HeroUI Popover
 *  that holds everything that used to sit loose beside it -- the account links and the
 *  appearance controls (skin / font / accent).
 *
 *  Opens on a tap or click, like the bell beside it and CardHelp. It used to open on hover
 *  where hovering is real; a modal popover covers its trigger with an underlay, so hover-open
 *  would close the moment the pointer moved, and one gesture that works everywhere beat two.
 *  React Aria brings outside-tap and Escape dismissal, focus return and staying on screen. */
export default function ProfileMenu({
  userId,
  name,
  roleLabel,
  links,
  showSync,
}: {
  userId: number;
  name: string;
  roleLabel: string;
  /** From lib/accountLinks: only what this role can open. */
  links: AccountLink[];
  /** False for roles that have no sync client (the platform owner): the row would say «not synced» forever. */
  showSync: boolean;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  // The cookie is cleared by the server; then the login form, with every screen of this person dropped.
  async function signOut() {
    await fetch("/api/logout", { method: "POST" }).catch(() => null);
    delete document.documentElement.dataset.prelineColor;
    invalidatePrefs();
    router.push("/login");
    router.refresh();
  }
  // Idea I8: a thin ring round the picture shows how far the first-steps list is; it goes when complete.
  const { role: tutRole, progress } = useTutorials();
  const steps = tutRole ? firstSteps(tutRole, progress, TUTORIALS) : null;
  const ring = steps && steps.total > 0 && !steps.complete ? steps : null;

  return (
    <div className="pm">
      <Popover isOpen={open} onOpenChange={setOpen}>
        <Button
          variant="ghost"
          isIconOnly
          className="pm__trigger"
          aria-label={`${name} — ${roleLabel}`}
        >
          {/* No person glyph beside the picture. The Avatar IS the person, and a generic
              silhouette next to an actual face says the same thing twice. */}
          <span
            className="pm__ring"
            data-on={ring ? "" : undefined}
            style={ring ? ({ "--ring": `${Math.round((ring.done / ring.total) * 100)}%` } as React.CSSProperties) : undefined}
          >
            <Avatar userId={userId} name={name} size={34} />
          </span>
        </Button>
        <Popover.Content placement="bottom end" offset={8} className="pm__panel">
          <Popover.Dialog aria-label="حساب و ظاهر" className="pm__dialog">
            <div className="pm__who">
              <Avatar userId={userId} name={name} size={38} />
              <div>
                <div className="pm__name">{name}</div>
                <div className="pm__role">{roleLabel}</div>
              </div>
            </div>

            {/* The switcher (owners only) is a RARE, deliberate, consequential action, so it lives
                here among "things about this account" rather than as a nav tab. */}
            {links.map((l) => (
              <Link key={l.href} className="pm__link" href={l.href} onClick={() => setOpen(false)}>
                <Icon name={l.icon} size="sm" /> {l.label}
              </Link>
            ))}

            <div className="pm__sep" />

            {showSync ? <SyncRow /> : null}

            <div className="pm__row pm__row--appearance">
              <span aria-hidden="true">پوسته</span>
              <SkinToggle />
            </div>
            <div className="pm__row">
              <span>قلم</span>
              <FontPicker />
            </div>
            <div className="pm__row">
              <span>رنگ</span>
              <PrelineColorPicker />
            </div>
            <div className="pm__row">
              <span>کنتراست بالا</span>
              <ContrastToggle />
            </div>

            <div className="pm__sep" />

            <ReportProblem className="pm__link" onOpen={() => setOpen(false)} />

            <Button variant="ghost" className="pm__link" onPress={() => void signOut()}>
              <Icon name="logout" size="sm" /> خروج از حساب
            </Button>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </div>
  );
}
