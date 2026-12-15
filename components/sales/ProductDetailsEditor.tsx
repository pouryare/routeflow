"use client";

import type { FormEvent, ReactNode } from "react";
import type { PackagingEdit, ProductEdit } from "@/lib/repo/catalogueAdmin";
import { FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import { usePostAction } from "@/lib/usePostAction";

function Field({ name, label, value, numeric, required }: {
  name: string; label: string; value: string | number | null; numeric?: boolean; required?: boolean;
}) {
  return <label className="grid gap-1">
    {label}
    <FieldInput name={name} defaultValue={value ?? ""} inputMode={numeric ? "decimal" : undefined}
      required={required} className="min-h-11 w-full rounded-md border border-[var(--border)] px-3" />
  </label>;
}

function EditForm({ id, title, children, parse }: {
  id: number; title: string; children: ReactNode; parse: (data: FormData) => ProductEdit | PackagingEdit;
}) {
  const { busy, message, send } = usePostAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(`/api/sales/products/${id}`, parse(new FormData(event.currentTarget)), "تغییرات ذخیره شد", "PATCH");
  }
  return <form onSubmit={submit} className="card grid gap-4 p-4">
    <SectionHead title={title} />
    <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    <button type="submit" disabled={busy} className="touch min-h-11 justify-self-start rounded-md border px-4">
      <Icon name="save" size="md" /> ذخیرهٔ تغییرات
    </button>
    {message && <p role="status">{message.text}</p>}
  </form>;
}

const get = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
function quantity(data: FormData, key: string) {
  const value = get(data, key).replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 15)).replace("٫", ".");
  return value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : -1;
}

export default function ProductDetailsEditor({ id, product, packs }: {
  id: number; product: ProductEdit; packs: PackagingEdit[];
}) {
  return <>
    <EditForm id={id} title="ویرایش مشخصات کالا" parse={(data) => ({
      name: get(data, "name"), baseUnit: get(data, "baseUnit"), weight: quantity(data, "weight") ?? -1,
      sku: get(data, "sku"), notes: get(data, "notes"), active: data.has("active"),
      sellOff: data.has("sellOff"), reorderPoint: quantity(data, "reorderPoint"), targetStock: quantity(data, "targetStock"),
    })}>
      <Field name="name" label="نام کالا" value={product.name} required />
      <Field name="baseUnit" label="واحد پایه" value={product.baseUnit} required />
      <Field name="weight" label="وزن هر واحد پایه (کیلوگرم)" value={product.weight} numeric required />
      <Field name="sku" label="کد کالا" value={product.sku} />
      <Field name="notes" label="یادداشت" value={product.notes} />
      <Field name="reorderPoint" label="آستانهٔ سفارش (واحد پایه)" value={product.reorderPoint} numeric />
      <Field name="targetStock" label="موجودی هدف (واحد پایه)" value={product.targetStock} numeric />
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={product.active} /> فعال</label>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="sellOff" defaultChecked={product.sellOff} /> فروش تا اتمام موجودی</label>
    </EditForm>
    {packs.map((pack) => <EditForm key={pack.packagingId} id={id} title={`ویرایش بسته‌بندی · ${pack.name}`} parse={(data) => ({
      packagingId: pack.packagingId, name: get(data, "name"), quantity: quantity(data, "quantity") ?? -1,
      barcode: get(data, "barcode"), active: data.has("active"),
    })}>
      <Field name="name" label="نام بسته‌بندی" value={pack.name} required />
      <Field name="quantity" label={`تعداد ${product.baseUnit} در هر بسته`} value={pack.quantity} numeric required />
      <Field name="barcode" label="بارکد" value={pack.barcode} />
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="active" defaultChecked={pack.active} /> فعال</label>
    </EditForm>)}
  </>;
}
