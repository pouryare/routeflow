"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import CompanySheet from "./CompanySheet";
import type { CompanyRow } from "@/lib/repo/companies";

export default function OwnCompany({ company }: { company: CompanyRow }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return <section className="card p-4"><h2>{company.name}</h2>
    <Button className="min-h-[44px]" onPress={() => setOpen(true)}><Icon name="edit" size="sm" />ویرایش اطلاعات شرکت</Button>
    {open && <CompanySheet editing={company} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); router.refresh(); }} />}
  </section>;
}
