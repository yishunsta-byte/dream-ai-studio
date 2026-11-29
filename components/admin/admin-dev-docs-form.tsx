"use client";

import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Operation } from "@/lib/dev-docs/model";
import styles from "./admin-dev-docs.module.css";

type Option = { value: string; label: string };
export function Field({ name, label, options, value, area, optional, onChange }: {
  name: string; label: string; options?: Option[]; value?: string; area?: boolean; optional?: boolean;
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
}) {
  return <label className={styles.field}>{label}
    {options ? <select name={name} required={!optional} defaultValue={value ?? ""} onChange={onChange}>
      <option value="">{optional ? "전체" : "선택"}</option>
      {options.map(entry => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
    </select> : area ? <textarea name={name} defaultValue={value} required={!optional} rows={5} />
      : <input name={name} defaultValue={value} required={!optional} maxLength={600} />}
  </label>;
}

export function DevCommand({ project, kind, fixed, label, children, destination }: {
  project: string; kind: Operation["kind"]; fixed?: Record<string, string | number>; label: string; children: ReactNode; destination?: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ serialized: string; event: string } | null>(null);
  const busy = useRef(false);

  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (busy.current) return;
    const fields = Object.fromEntries([...new FormData(ev.currentTarget)].filter(([, value]) => typeof value === "string" && value !== ""));
    const raw = {
      ...fields, ...fixed, kind,
      ...(typeof fields.dependencies === "string" ? { dependencies: fields.dependencies.split(",").map(value => value.trim()).filter(Boolean) } : {}),
    };
    const serialized = JSON.stringify(raw);
    busy.current = true;
    setPending(true);
    setNotice("");
    try {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serialized)));
      const storageKey = `dev-docs:${project}:${Array.from(digest, b => b.toString(16).padStart(2, "0")).join("")}`;
      let event = attempt.current?.serialized === serialized ? attempt.current.event : crypto.randomUUID();
      try {
        const saved = sessionStorage.getItem(storageKey);
        if (saved) event = saved;
        else sessionStorage.setItem(storageKey, event);
      } catch { /* Retain the in-memory event when session storage is unavailable. */ }
      attempt.current = { serialized, event };
      const response = await fetch(`/api/admin/dev-docs/${encodeURIComponent(project)}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event, operation: raw }),
      });
      const data = await response.json();
      if (!response.ok) { setNotice(data.error || "저장하지 못했습니다."); return; }
      try { sessionStorage.removeItem(storageKey); } catch { /* The server already recorded the outcome. */ }
      attempt.current = null;
      setNotice(data.status === "conflict" ? "원문 버전 충돌을 기록했습니다." : "기록했습니다.");
      if (destination) router.push(destination.replace("{id}", encodeURIComponent(data.id)));
      router.refresh();
    } catch { setNotice("결과를 확인하지 못했습니다. 같은 입력으로 다시 제출하면 기존 처리 결과를 확인합니다."); }
    finally { setPending(false); busy.current = false; }
  }

  return <form className={styles.form} onSubmit={submit}>
    {children}
    <div className={styles.actions}><button type="submit" disabled={pending}>{pending ? "저장 중…" : label}</button>
      <span role="status">{notice}</span></div>
  </form>;
}
