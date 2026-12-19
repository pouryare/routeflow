"use client";

import type { FormEvent, ReactNode } from "react";
import type { PackagingEdit, ProductEdit } from "@/lib/repo/catalogueAdmin";
import { FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import { useBusinessFormDraft } from "@/lib/useFormDraft";
import { usePostAction } from "@/lib/usePostAction";

type Values = Record<string, string | number | boolean | null>;
type DraftField = (name: string) => [Values[string], (value: Values[string]) => void];
function Field({ name, label, field, numeric, required }: {
  name: string; label: string; field: DraftField; numeric?: boolean; required?: boolean;
}) {
  const [value, setValue] = field(name);
  return <label className="grid gap-1">
    {label}
    <FieldInput name={name} value={typeof value === "boolean" ? "" : value ?? ""} onChange={e => setValue(e.target.value)}
      inputMode={numeric ? "decimal" : undefined}
      required={required} className="min-h-11 w-full rounded-md border border-[var(--border)] px-3" />
  </label>;
}

function Check({ name, label, field }: { name: string; label: string; field: DraftField }) {
  const [value,setValue] = field(name);
  return <label className="flex min-h-11 items-center gap-2">
    <input type="checkbox" name={name} checked={Boolean(value)} onChange={e => setValue(e.target.checked)} /> {label}
  </label>;
}

function EditForm({ id, identity, initial, title, children, parse }: {
  id: number; identity: string; initial: Values; title: string; children: (field: DraftField) => ReactNode;
  parse: (data: FormData) => ProductEdit | PackagingEdit;
}) {
  const draft = useBusinessFormDraft("product-details.v1", `${id}:${identity}`, () => initial);
  const { busy, message, send } = usePostAction();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const revision = draft.revision();
    const payload = parse(new FormData(event.currentTarget));
    if (await send(`/api/sales/products/${id}`, payload, "تغییرات ذخیره شد", "PATCH")) {
      draft.clearSubmitted(revision, { ...payload });
    }
  }
  return <form onSubmit={submit} className="card grid gap-4 p-4">
    <SectionHead title={title} />
    <div className="grid gap-3 sm:grid-cols-2">{children(draft.field)}</div>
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
    <EditForm id={id} identity="product" initial={{ ...product }} title="ویرایش مشخصات کالا" parse={(data) => ({
      name: get(data, "name"), baseUnit: get(data, "baseUnit"), weight: quantity(data, "weight") ?? -1,
      sku: get(data, "sku"), notes: get(data, "notes"), active: data.has("active"),
      sellOff: data.has("sellOff"), reorderPoint: quantity(data, "reorderPoint"), targetStock: quantity(data, "targetStock"),
    })}>
      {field => <>
      <Field name="name" label="نام کالا" field={field} required />
      <Field name="baseUnit" label="واحد پایه" field={field} required />
      <Field name="weight" label="وزن هر واحد پایه (کیلوگرم)" field={field} numeric required />
      <Field name="sku" label="کد کالا" field={field} />
      <Field name="notes" label="یادداشت" field={field} />
      <Field name="reorderPoint" label="آستانهٔ سفارش (واحد پایه)" field={field} numeric />
      <Field name="targetStock" label="موجودی هدف (واحد پایه)" field={field} numeric />
      <Check name="active" label="فعال" field={field} />
      <Check name="sellOff" label="فروش تا اتمام موجودی" field={field} />
      </>}
    </EditForm>
    {packs.map((pack) => <EditForm key={pack.packagingId} id={id} identity={String(pack.packagingId)} initial={{ ...pack }} title={`ویرایش بسته‌بندی · ${pack.name}`} parse={(data) => ({
      packagingId: pack.packagingId, name: get(data, "name"), quantity: quantity(data, "quantity") ?? -1,
      barcode: get(data, "barcode"), active: data.has("active"),
    })}>
      {field => <>
      <Field name="name" label="نام بسته‌بندی" field={field} required />
      <Field name="quantity" label={`تعداد ${product.baseUnit} در هر بسته`} field={field} numeric required />
      <Field name="barcode" label="بارکد" field={field} />
      <Check name="active" label="فعال" field={field} />
      </>}
    </EditForm>)}
  </>;
}
