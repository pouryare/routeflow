"use client";

import { Button } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import SmartPicker, { PickerCreate, type PickerCreateAction } from "@/components/mobile/SmartPicker";
import { type Role } from "@/lib/roles";
import { hasAllGroups } from "@/lib/userGroups";

export default function UserGroupField({ role, label, groups, value, onChange, create }: {
  role: Role;
  label: string;
  groups: { id: number; name: string }[];
  value: number[];
  onChange: (ids: number[]) => void;
  create: PickerCreateAction;
}) {
  if (hasAllGroups(role)) {
    return <Button aria-label={label} isDisabled variant="secondary" className="min-h-11 justify-start">
      <Icon name="users" size="sm" /> همه گروه‌ها
    </Button>;
  }

  if (role !== "group_manager") {
    return <SmartPicker scope="admin-groups" label={label} create={create}
      items={groups.map((g) => ({ id: String(g.id), label: g.name }))}
      value={value[0]?.toString() ?? ""} onChange={(id) => onChange([Number(id)])}
      placeholder="گروه را انتخاب کنید" />;
  }

  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {groups.map((group) => {
        const selected = value.includes(group.id);
        return <Button key={group.id} variant={selected ? "primary" : "secondary"} size="sm"
          aria-pressed={selected} className="touch min-h-11 max-w-full whitespace-normal"
          onPress={() => onChange(selected ? value.filter((id) => id !== group.id) : [...value, group.id])}>
          {selected && <Icon name="check" size="sm" />}
          {group.name}
        </Button>;
      })}
      <PickerCreate create={create} onCreated={(id) => onChange([...new Set([...value, Number(id)])])} />
    </div>
  );
}
