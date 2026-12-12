"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/primitives";
import { applyDevkitRestore, previewDevkitRestore, type DevkitFailure, type DevkitKitId, type DevkitPreview } from "./devkit-client";
import styles from "./admin-devkit.module.css";

// 복원(DESIGN-DEVKIT-RESTORE-PREFLIGHT-1211 기준): 서버 미리보기만 그리고, 파일을 바꾸면 미리보기·확인 입력을 비운다.
// 실행은 미리보기 SHA-256과 같은 파일로 한 번만 보낸다. 응답을 못 받아도 자동으로 다시 보내지 않는다.
export function DevkitRestore({ kit, title, locked, run, fail, say }: {
  kit: DevkitKitId; title: string; locked: boolean;
  run: (kind: "preview" | "apply", work: (signal: AbortSignal) => Promise<void>) => void;
  fail: (outcome: DevkitFailure, signal: AbortSignal) => Promise<void>;
  say: (tone: "ok" | "warn" | "error", text: string) => void;
}) {
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<DevkitPreview | null>(null);
  const [typed, setTyped] = useState("");
  const [working, setWorking] = useState<"preview" | "apply">();
  const fileField = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLDivElement>(null);
  // 실행 버튼이 사라지면 초점을 파일 선택으로 돌린다(DESIGN-DEVKIT-RESTORE-FOCUS-1212). 처리 중엔 파일 선택이 잠겨 있으니 잠금이 풀린 렌더에서 한 번만 옮긴다.
  // 기다리는 동안 사용자가 복원 영역 밖으로 초점을 옮겼으면 그 자리를 빼앗지 않는다(초점이 없거나 이 영역 안일 때만 옮김).
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current || locked) return;
    refocus.current = false;
    const here = document.activeElement;
    if (here && here !== document.body && !area.current?.contains(here)) return;
    fileField.current?.focus();
  }, [locked]);
  const reset = () => { setPreview(null); setTyped(""); };

  function load() {
    if (!file) { say("error", "복원할 백업 파일을 먼저 골라 주세요."); return; }
    reset(); setWorking("preview");
    run("preview", async signal => {
      try {
        const result = await previewDevkitRestore(kit, file, signal);
        if (signal.aborted) return;
        if (result.kind !== "ok") return fail(result, signal);
        setPreview(result.value);
        say("ok", `미리보기를 불러왔어요. 표 ${result.value.restore.length}개, ${result.value.totalRows}행을 되넣어요.`);
      } finally { setWorking(undefined); }
    });
  }

  function apply() {
    if (!file || !preview || typed !== preview.confirm) return;
    const sent = preview;
    setWorking("apply");
    run("apply", async signal => {
      try {
        const result = await applyDevkitRestore(kit, file, sent.sha256, signal);
        if (signal.aborted) return;
        reset();
        refocus.current = true; // 결과 문구는 카드의 상태 영역이 읽어 준다.
        if (result.kind !== "ok") return fail(result, signal);
        setFile(null);
        if (fileField.current) fileField.current.value = "";
        const rows = result.value.done.reduce((sum, item) => sum + item.rows, 0);
        say("ok", `복원했어요. 표 ${result.value.done.length}개, ${rows}행을 되넣었어요. 지운 행은 없어요.`);
      } finally { setWorking(undefined); }
    });
  }

  const skippedOther = preview ? preview.skipped.filter(name => !preview.skippedNoKey.includes(name)) : [];
  return <div className={styles.restore} ref={area}>
    <label htmlFor={`${id}-file`}>복원할 백업 파일(.json)</label>
    <input id={`${id}-file`} ref={fileField} type="file" accept="application/json,.json" disabled={locked}
      onChange={event => { setFile(event.currentTarget.files?.[0] ?? null); reset(); }} />
    <Button variant="secondary" size="sm" disabled={locked || !file} loading={working === "preview"} loadingLabel="불러오는 중" onClick={load}>
      복원 미리보기
    </Button>
    {preview && <div className={styles.preview} aria-labelledby={`${id}-preview`}>
      <h4 id={`${id}-preview`}>복원 미리보기 · {title}</h4>
      <p>배포판 {preview.kitVersion} · 백업 {new Date(preview.createdAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} · SHA-256 {preview.sha256.slice(0, 12)}…</p>
      <table className={styles.table}>
        <caption className="sr-only">되넣을 표와 행 수</caption>
        <thead><tr><th scope="col">표</th><th scope="col">행 수</th></tr></thead>
        <tbody>{preview.restore.map(item => <tr key={item.name}><td>{item.name}</td><td>{item.rows}</td></tr>)}</tbody>
      </table>
      {preview.skippedNoKey.length > 0 && <p>기본 키가 없어 되넣지 않는 표: {preview.skippedNoKey.join(", ")}</p>}
      {skippedOther.length > 0 && <p>지금 키트 DB에 없어 되넣지 않는 표: {skippedOther.join(", ")}</p>}
      <p className={styles.note}>같은 기본 키의 행은 백업 값으로 덮어쓰고, 없는 행은 추가해요. 기존 행을 지우지는 않아요.</p>
      <label htmlFor={`${id}-confirm`}>확인하려면 「{preview.confirm}」을 그대로 입력해 주세요</label>
      <input id={`${id}-confirm`} value={typed} autoComplete="off" spellCheck={false} disabled={locked}
        onChange={event => setTyped(event.currentTarget.value)} />
      <Button variant="danger" size="sm" disabled={locked || typed !== preview.confirm} loading={working === "apply"} loadingLabel="복원 중" onClick={apply}>
        복원 실행
      </Button>
    </div>}
  </div>;
}
