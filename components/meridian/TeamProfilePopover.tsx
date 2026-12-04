"use client";

import { useState } from "react";
import { Button, Popover } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import Avatar from "@/components/meridian/Avatar";
import BottomSheet from "@/components/mobile/BottomSheet";
import { useIsNarrow } from "@/lib/useIsNarrow";
import { faNum, faToman } from "@/lib/format";

type Props = { name: string; orders: number; kg: number; revenue: number };

function ProfileStats({ orders, kg, revenue }: Props) {
  return <dl>
    <div><dt>سفارش</dt><dd>{faNum(orders)}</dd></div>
    <div><dt>وزن</dt><dd>{faNum(kg, { maximumFractionDigits: 1 })} کیلو</dd></div>
    <div><dt>مبلغ سفارش‌ها</dt><dd>{faToman(revenue)}</dd></div>
  </dl>;
}

export default function TeamProfilePopover(props: Props) {
  const narrow = useIsNarrow();
  const [open, setOpen] = useState(false);
  if (narrow) return <>
    <Button isIconOnly variant="ghost" className="cradle__trigger" aria-label={`عملکرد امروز ${props.name}`}
      aria-haspopup="dialog" aria-expanded={open} onPress={() => setOpen(true)}>
      <Icon name="user" size="sm" /><Avatar name={props.name} count={props.orders} size={28} />
    </Button>
    <BottomSheet open={open} title={`عملکرد امروز ${props.name}`} closeLabel="بستن عملکرد همکار" onClose={() => setOpen(false)}>
      <ProfileStats {...props} />
    </BottomSheet>
  </>;
  return (
    <Popover>
      <Button isIconOnly variant="ghost" className="cradle__trigger" aria-label={`عملکرد امروز ${props.name}`}>
        <Icon name="user" size="sm" /><Avatar name={props.name} count={props.orders} size={28} />
      </Button>
      <Popover.Content className="team-profile-popover" placement="bottom start" offset={8}>
        <Popover.Dialog aria-label={`عملکرد امروز ${props.name}`} dir="rtl">
          <Popover.Heading>{props.name}</Popover.Heading>
          <ProfileStats {...props} />
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
