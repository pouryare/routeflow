"use client";

import { useEffect } from "react";
import { bindDraftScope } from "@/lib/useFormDraft";

export default function DraftScope({ scope }: { scope: string }) {
  useEffect(() => bindDraftScope(scope), [scope]);
  return null;
}
