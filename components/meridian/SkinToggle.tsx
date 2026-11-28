"use client";

import { Radio, RadioGroup } from "@heroui/react";
import { useTheme } from "@/components/ThemeToggle";
import { isTheme, switchTheme } from "@/lib/theme";

const OPTIONS = [
  { id: "light", label: "روشن" },
  { id: "dark", label: "تاریک" },
] as const;

export default function SkinToggle() {
  const [theme] = useTheme();

  return (
    <RadioGroup aria-label="پوستهٔ برنامه" orientation="horizontal" value={theme} className="appearance-picker"
      onChange={(value) => {
        if (isTheme(value) && value !== theme) switchTheme(value, { clientX: 0, clientY: 0, detail: 0 });
      }}>
      {OPTIONS.map(({ id, label }) => (
        <Radio key={id} value={id} className="appearance-picker__option">
          <Radio.Content className="touch appearance-picker__choice">
            <span className="appearance-picker__preview" data-preview-skin={id} aria-hidden="true">
              <span /><span />
            </span>
            <span className="flex items-center gap-2">
              <Radio.Control><Radio.Indicator /></Radio.Control>
              {label}
            </span>
          </Radio.Content>
        </Radio>
      ))}
    </RadioGroup>
  );
}
