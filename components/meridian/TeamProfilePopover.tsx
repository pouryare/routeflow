"use client";

import { Button, Popover } from "@heroui/react";
import Avatar from "@/components/meridian/Avatar";
import { faNum, faToman } from "@/lib/format";

export default function TeamProfilePopover({ name, orders, kg, revenue }: {
  name: string;
  orders: number;
  kg: number;
  revenue: number;
}) {
  return (
    <Popover>
      <Button isIconOnly variant="ghost" className="cradle__trigger" aria-label={`عملکرد امروز ${name}`}>
        <Avatar name={name} count={orders} size={28} />
      </Button>
      <Popover.Content className="team-profile-popover" placement="bottom start" offset={8}>
        <Popover.Dialog aria-label={`عملکرد امروز ${name}`} dir="rtl">
          <Popover.Heading>{name}</Popover.Heading>
          <dl>
            <div><dt>سفارش</dt><dd>{faNum(orders)}</dd></div>
            <div><dt>وزن</dt><dd>{faNum(kg, { maximumFractionDigits: 1 })} کیلو</dd></div>
            <div><dt>مبلغ سفارش‌ها</dt><dd>{faToman(revenue)}</dd></div>
          </dl>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
