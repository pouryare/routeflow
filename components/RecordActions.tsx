"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon, type IconName } from "@/components/meridian/Icon";

export interface RecordAction {
  id: string;
  label: string;
  icon: IconName;
  run: () => void;
  confirmation?: string;
}

export default function RecordActions({ title, actions, disabled = false }: {
  title: string;
  actions: RecordAction[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const selected = actions.find((action) => action.id === confirming);

  function close() {
    setConfirming(null);
    setOpen(false);
  }

  if (actions.length === 0) return null;
  return (
    <>
      <Button variant="ghost" className="touch" aria-label={`عملیات ${title}`}
        aria-haspopup="dialog" aria-expanded={open} isDisabled={disabled}
        onPress={() => setOpen(true)}>
        <Icon name="more" size="sm" /> عملیات
      </Button>
      <BottomSheet open={open} title={`عملیات ${title}`} closeLabel="بستن عملیات" onClose={close}>
        <div className="grid gap-2">
          {selected?.confirmation ? (
            <>
              <p className="m-0 text-sm">{selected.confirmation}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" className="touch" onPress={() => { close(); selected.run(); }}>
                  <Icon name={selected.icon} size="sm" /> {selected.label}
                </Button>
                <Button variant="secondary" className="touch" onPress={() => setConfirming(null)}>
                  <Icon name="arrow-right" size="sm" /> بازگشت به عملیات
                </Button>
              </div>
            </>
          ) : actions.map((action) => (
            <Button key={action.id} variant={action.confirmation ? "danger" : "secondary"} className="touch justify-start"
              onPress={() => {
                if (action.confirmation) setConfirming(action.id);
                else { close(); action.run(); }
              }}>
              <Icon name={action.icon} size="sm" /> {action.label}
            </Button>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}
