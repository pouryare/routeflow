"use client";

import { Button } from "@heroui/react";
import { useState } from "react";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLES, roleLabel, type Role } from "@/lib/roles";
import { ASSIGNABLE_ROLES } from "@/lib/flows/userAdd";
import { FieldInput } from "@/components/FieldInput";
import CheckField from "@/components/CheckField";
import { matchesQuery } from "@/lib/persian";

const roles = ASSIGNABLE_ROLES(ROLES);

export default function UserRoleField({ label, value, onChange, disabled }: {
  label: string;
  value: Role[];
  onChange: (roles: Role[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const visible = roles.filter((role) => matchesQuery(`${ROLE_LABEL[role]} ${ROLE_DESCRIPTION[role]}`, query));
  return (
    <>
      <Button variant="secondary" className="touch h-auto min-h-11 w-full justify-between whitespace-normal text-start"
        aria-label={`${label}، ${value.map(roleLabel).join("، ")}`}
        aria-haspopup="dialog" aria-expanded={open} isDisabled={disabled} onPress={() => { setQuery(""); setOpen(true); }}>
        {value.map(roleLabel).join("، ") || "انتخاب نقش‌ها"}
        <Icon name="chevron-down" size="sm" />
      </Button>
      <BottomSheet open={open} title={label} closeLabel="بستن انتخاب نقش‌ها" onClose={() => setOpen(false)}>
        <FieldInput value={query} onChange={(event) => setQuery(event.target.value)} aria-label="جستجوی نقش‌ها" placeholder="جستجوی نقش‌ها" />
        <div role="group" aria-label={label} className="mt-2 grid gap-2">
          {visible.map((role) => {
            const selected = value.includes(role);
            return <CheckField key={role} checked={selected}
              className="rounded-lg border border-border p-2"
              onChange={(on) => onChange(on ? [...value.filter((r) => roles.includes(r)), role] : value.filter((r) => r !== role))}>
              <span><strong className="block">{ROLE_LABEL[role]}</strong><small className="text-text-muted">{ROLE_DESCRIPTION[role]}</small></span>
            </CheckField>;
          })}
          {visible.length === 0 && <p role="status">نقشی پیدا نشد.</p>}
        </div>
        <Button variant="primary" className="touch mt-3 min-h-11" onPress={() => setOpen(false)}>
          <Icon name="check" size="sm" /> پایان انتخاب
        </Button>
      </BottomSheet>
    </>
  );
}
