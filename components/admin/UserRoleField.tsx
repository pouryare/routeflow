"use client";

import { Button } from "@heroui/react";
import { useState } from "react";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import { ROLE_LABEL, ROLES, roleLabel, type Role } from "@/lib/roles";
import { ASSIGNABLE_ROLES } from "@/lib/flows/userAdd";

const roles = ASSIGNABLE_ROLES(ROLES);

export default function UserRoleField({ label, value, onChange, disabled }: {
  label: string;
  value: Role[];
  onChange: (roles: Role[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className="touch h-auto min-h-11 w-full justify-between whitespace-normal text-start"
        aria-label={`${label}، ${value.map(roleLabel).join("، ")}`}
        aria-haspopup="dialog" isDisabled={disabled} onPress={() => setOpen(true)}>
        {value.map(roleLabel).join("، ") || "انتخاب نقش‌ها"}
        <Icon name="chevron-down" size="sm" />
      </Button>
      <BottomSheet open={open} title={label} closeLabel="بستن انتخاب نقش‌ها" onClose={() => setOpen(false)}>
        <div role="group" aria-label={label} className="flex flex-wrap gap-2">
          {roles.map((role) => {
            const selected = value.includes(role);
            return <Button key={role} variant={selected ? "primary" : "secondary"} size="sm"
              aria-pressed={selected} className="touch min-h-11 max-w-full whitespace-normal"
              onPress={() => onChange(selected ? value.filter((r) => r !== role) : [...value.filter((r) => roles.includes(r)), role])}>
              {selected && <Icon name="check" size="sm" />}
              {ROLE_LABEL[role]}
            </Button>;
          })}
        </div>
        <Button variant="primary" className="touch mt-3 min-h-11" onPress={() => setOpen(false)}>
          <Icon name="check" size="sm" /> پایان انتخاب
        </Button>
      </BottomSheet>
    </>
  );
}
