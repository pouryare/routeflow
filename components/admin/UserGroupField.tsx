"use client";

import { Icon } from "@/components/meridian/Icon";
import SmartPicker, { type PickerCreateAction } from "@/components/mobile/SmartPicker";
import { type Role } from "@/lib/roles";
import { allowsMultipleGroups, hasAllGroups } from "@/lib/userGroups";

export default function UserGroupField({ role, label, groups, value, onChange, create }: {
  role: Role;
  label: string;
  groups: { id: number; name: string }[];
  value: number[];
  onChange: (ids: number[]) => void;
  create: PickerCreateAction;
}) {
  if (hasAllGroups(role)) {
    return <div className="picker-trigger" role="group" aria-label={label}>
      <span>همه گروه‌ها</span>
      <Icon name="users" size="md" />
    </div>;
  }

  const multiple = allowsMultipleGroups(role);
  return <SmartPicker scope="admin-groups" label={label} create={create}
    items={groups.map((group) => ({ id: String(group.id), label: group.name }))}
    value={value[0]?.toString() ?? ""}
    multiple={multiple ? value.map(String) : undefined}
    onChange={(id) => {
      const groupId = Number(id);
      onChange(multiple
        ? (value.includes(groupId) ? value.filter((existing) => existing !== groupId) : [...value, groupId])
        : [groupId]);
    }}
    placeholder={multiple ? "گروه‌ها را انتخاب کنید" : "گروه را انتخاب کنید"} />;
}
