"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSessionBoundary } from "@/components/auth/session-boundary";
import { Button, Callout, StatusPill } from "@/components/ui/primitives";
import type { Status } from "@/lib/ui/status";
import { DevkitRestore } from "./admin-devkit-restore";
import { backupDevkitSite, checkDevkitSite, readDevkitSite, readDevkitSites, saveDevkitSite,
  type DevkitBackup, type DevkitFailure, type DevkitSite, type DevkitSiteInput } from "./devkit-client";
import { devkitCheckMessages, devkitFailureText } from "./devkit-messages";
import styles from "./admin-devkit.module.css";

// DEVKIT-ADMIN-FRONT-1211: 키트 카드 네 개. 한 카드에서는 한 번에 한 작업만 보낸다(등록·확인·백업·복원 미리보기·복원).
// 응답을 받지 못한 요청은 자동으로 다시 보내지 않고, 최신 상태를 다시 불러오라고 안내한다.
type Tone = "ok" | "warn" | "error";
type Say = (tone: Tone, text: string) => void;
type Run = (kind: string, work: (signal: AbortSignal) => Promise<void>) => void;

const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const when = (iso: string | null) => iso ? `${time.format(new Date(iso))} (한국시간)` : "기록 없음";
const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;

function summary(site: DevkitSite): { status: Status; label: string } {
  if (!site.kitVersion) return { status: "locked", label: "배포판 없음" };
  if (!site.configured) return { status: "queued", label: "미등록" };
  if (!site.lastCheck) return { status: "queued", label: "확인 전" };
  return site.lastCheck.code === "ok" ? { status: "done", label: "정상" } : { status: "warning", label: "확인 필요" };
}

function SiteForm({ site, locked, run, fail, say, onSite }: {
  site: DevkitSite; locked: boolean; run: Run; fail: (outcome: DevkitFailure, signal: AbortSignal) => Promise<void>; say: Say;
  onSite: (site: DevkitSite) => void;
}) {
  const id = useId();
  const [siteUrl, setSiteUrl] = useState(site.siteUrl ?? "");
  const [supabaseUrl, setSupabaseUrl] = useState(site.supabaseUrl ?? "");
  const [keyMode, setKeyMode] = useState<"keep" | "replace" | "clear">(site.keySaved ? "keep" : "replace");
  const keyField = useRef<HTMLInputElement>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked) return;
    // 키 값은 입력 칸에서 바로 읽어 요청 본문에만 싣고, 보내자마자 칸을 비운다(화면 상태에 두지 않는다).
    const typedKey = keyField.current?.value.trim() ?? "";
    if (keyField.current) keyField.current.value = "";
    // 저장된 키가 있는데 키트 Supabase 주소만 바꾸면 서버가 key_needs_reentry로 거절한다. 보내기 전에 같은 안내를 먼저 보여 준다.
    if (keyMode === "keep" && site.keySaved && supabaseUrl.trim() && supabaseUrl.trim() !== site.supabaseUrl) {
      say("error", devkitFailureText({ kind: "code", code: "key_needs_reentry", status: 400 })); return;
    }
    if (keyMode === "replace" && site.keySaved && !typedKey) { say("error", "새 관리자 키를 넣거나 '지금 키 유지'를 골라 주세요."); return; }
    const input: DevkitSiteInput = { expectedVersion: site.version, siteUrl: siteUrl.trim(), supabaseUrl: supabaseUrl.trim() || null };
    if (keyMode === "clear") input.serviceKey = null;
    else if (keyMode === "replace" && typedKey) input.serviceKey = typedKey;
    run("save", async signal => {
      const result = await saveDevkitSite(site.kit, input, signal);
      if (signal.aborted) return;
      if (result.kind !== "ok") return fail(result, signal);
      onSite(result.value);
      say("ok", "저장했어요. '연결 확인'으로 사이트와 키트 DB 응답을 확인해 주세요.");
    });
  }

  return <details className={styles.edit}>
    <summary>{site.configured ? "사이트 정보 고치기" : "사이트 등록"}</summary>
    <form className={styles.form} onSubmit={submit} noValidate>
      <label htmlFor={`${id}-site`}>사이트 주소</label>
      <input id={`${id}-site`} type="url" inputMode="url" required placeholder="https://" value={siteUrl} disabled={locked}
        autoComplete="off" spellCheck={false} onChange={event => setSiteUrl(event.currentTarget.value)} />
      <label htmlFor={`${id}-db`}>키트 Supabase 주소(선택)</label>
      <input id={`${id}-db`} type="url" inputMode="url" placeholder="https://프로젝트.supabase.co" value={supabaseUrl} disabled={locked}
        autoComplete="off" spellCheck={false} onChange={event => setSupabaseUrl(event.currentTarget.value)} />
      <fieldset className={styles.keyChoice} disabled={locked}>
        <legend>키트 DB 관리자 키(service role)</legend>
        {site.keySaved && <>
          <label><input type="radio" name={`${id}-key`} checked={keyMode === "keep"} onChange={() => setKeyMode("keep")} /> 지금 키 유지</label>
          <label><input type="radio" name={`${id}-key`} checked={keyMode === "replace"} onChange={() => setKeyMode("replace")} /> 새 키로 바꾸기</label>
          <label><input type="radio" name={`${id}-key`} checked={keyMode === "clear"} onChange={() => setKeyMode("clear")} /> 키 지우기</label>
        </>}
        {keyMode === "replace" && <>
          <label htmlFor={`${id}-secret`}>{site.keySaved ? "새 관리자 키" : "관리자 키(선택)"}</label>
          <input id={`${id}-secret`} ref={keyField} type="password" autoComplete="off" spellCheck={false} aria-describedby={`${id}-secret-note`} />
          <p id={`${id}-secret-note`} className={styles.note}>저장하면 서버가 암호화해 보관해요. 저장 뒤에는 이 화면에서도 다시 볼 수 없어요.</p>
        </>}
      </fieldset>
      <div className={styles.actions}>
        <Button type="submit" size="sm" disabled={locked}>저장</Button>
      </div>
    </form>
  </details>;
}

function Backups({ backups }: { backups: DevkitBackup[] }) {
  if (!backups.length) return <p>아직 이 관리자 페이지에서 만든 백업이 없어요.</p>;
  return <div className={styles.tableWrap}><table className={styles.table}>
    <caption className="sr-only">최근 백업 기록(최대 10개)</caption>
    <thead><tr><th scope="col">만든 때</th><th scope="col">배포판</th><th scope="col">행 수</th><th scope="col">크기</th><th scope="col">SHA-256</th></tr></thead>
    <tbody>{backups.map(item => <tr key={item.id}>
      <td>{when(item.createdAt)}</td><td>{item.kitVersion}</td>
      <td>{Object.values(item.tableCounts).reduce((sum, rows) => sum + rows, 0)}</td>
      <td>{size(item.sizeBytes)}</td><td><code>{item.sha256.slice(0, 12)}…</code></td>
    </tr>)}</tbody>
  </table></div>;
}

function DevkitCard({ site, onSite }: { site: DevkitSite; onSite: (site: DevkitSite) => void }) {
  const id = useId();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<{ tone: Tone; text: string }>();
  const [backups, setBackups] = useState<DevkitBackup[] | null>(null);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);

  const say: Say = (tone, text) => setMessage({ tone, text });
  const run: Run = (kind, work) => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(kind); setMessage(undefined);
    void work(controller.signal).catch(() => say("error", devkitFailureText({ kind: "failed" }))).finally(() => {
      if (current.current !== controller) return;
      current.current = null; setBusy(undefined);
    });
  };
  // 실패 안내 뒤, 다른 곳에서 바뀌었거나(stale) 응답을 못 받았으면(lost) 최신 상태를 한 번 다시 읽는다(요청을 다시 보내지는 않는다).
  async function fail(outcome: DevkitFailure, signal: AbortSignal) {
    say(outcome.kind === "code" && outcome.code === "busy" ? "warn" : "error", devkitFailureText(outcome));
    if (!(outcome.kind === "lost" || (outcome.kind === "code" && outcome.code === "stale"))) return;
    const fresh = await readDevkitSite(site.kit, signal);
    if (!signal.aborted && fresh.kind === "ok") { onSite(fresh.value.site); setBackups(fresh.value.backups); }
  }

  function check() {
    run("check", async signal => {
      const result = await checkDevkitSite(site.kit, signal);
      if (signal.aborted) return;
      if (result.kind !== "ok") return fail(result, signal);
      onSite({ ...site, lastCheck: result.value });
      say(result.value.code === "ok" ? "ok" : "warn", devkitCheckMessages[result.value.code]);
    });
  }
  function backup() {
    run("backup", async signal => {
      const result = await backupDevkitSite(site.kit, signal);
      if (signal.aborted) return;
      if (result.kind !== "ok") return fail(result, signal);
      const url = URL.createObjectURL(result.value.blob);
      const link = document.createElement("a");
      link.href = url; link.download = result.value.fileName;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      say("ok", `백업 파일 ${result.value.fileName}을 내려받았어요(SHA-256 ${result.value.sha256.slice(0, 12)}…). 안전한 곳에 보관해 주세요.`);
      const fresh = await readDevkitSite(site.kit, signal);
      if (!signal.aborted && fresh.kind === "ok") { onSite(fresh.value.site); setBackups(fresh.value.backups); }
    });
  }
  function loadBackups() {
    run("history", async signal => {
      const result = await readDevkitSite(site.kit, signal);
      if (signal.aborted) return;
      if (result.kind !== "ok") return fail(result, signal);
      onSite(result.value.site); setBackups(result.value.backups);
    });
  }

  const state = summary(site);
  const locked = busy !== undefined;
  const canBackup = site.configured && site.keySaved && !!site.kitVersion;
  const blockedReason = !site.configured ? "먼저 사이트를 등록해 주세요."
    : !site.keySaved ? "키트 DB 관리자 키를 등록하면 백업·복원할 수 있어요." : undefined;
  return <li className={styles.card} aria-labelledby={`${id}-title`} aria-busy={locked || undefined}>
    <div className={styles.cardHead}>
      <h2 id={`${id}-title`}>{site.title}</h2>
      <StatusPill status={state.status}>{state.label}</StatusPill>
    </div>
    <dl className={styles.facts}>
      <dt>배포판</dt><dd>{site.kitVersion ? `키트 ${site.kitVersion}${site.appVersion ? ` · 앱 ${site.appVersion}` : ""}` : "없음"}</dd>
      <dt>사이트</dt><dd>{site.siteUrl ? <a href={site.siteUrl} target="_blank" rel="noopener noreferrer">{site.siteUrl}<span className="sr-only">(새 창)</span></a> : "미등록"}</dd>
      <dt>키트 DB</dt><dd>{site.supabaseUrl ?? "미등록"}</dd>
      <dt>관리자 키</dt><dd>{site.keySaved ? "저장됨" : "없음"}</dd>
      <dt>마지막 확인</dt><dd>{site.lastCheck ? `${when(site.lastCheck.checkedAt)} · ${devkitCheckMessages[site.lastCheck.code]}` : "기록 없음"}</dd>
      <dt>마지막 백업</dt><dd>{when(site.lastBackupAt)}</dd>
    </dl>
    <p className={styles.message} data-tone={message?.tone} role="status" aria-live="polite">{message?.text}</p>
    {site.kitVersion && <SiteForm key={site.version} site={site} locked={locked} run={run} fail={fail} say={say} onSite={onSite} />}
    {!site.kitVersion ? <p className={styles.note}>아직 배포판이 없는 키트예요. 배포판이 나오면 여기서 등록할 수 있어요.</p> : <div className={styles.actions}>
      <Button variant="secondary" size="sm" disabled={locked || !site.configured} loading={busy === "check"} loadingLabel="확인 중" onClick={check}>연결 확인</Button>
      <Button variant="secondary" size="sm" disabled={locked || !canBackup} loading={busy === "backup"} loadingLabel="백업 중"
        disabledReason={!canBackup ? blockedReason : undefined} focusableWhenBlocked onClick={backup}>백업 내려받기</Button>
      <Button variant="ghost" size="sm" disabled={locked || !site.configured} loading={busy === "history"} loadingLabel="불러오는 중" onClick={loadBackups}>백업 기록 보기</Button>
    </div>}
    {backups && <Backups backups={backups} />}
    {canBackup && <details className={styles.edit}>
      <summary>백업 파일로 복원</summary>
      <p className={styles.note}>복원은 백업 파일의 행을 키트 DB에 되넣어요(같은 기본 키는 덮어쓰고, 지우는 행은 없어요).</p>
      <DevkitRestore kit={site.kit} title={site.title} locked={locked} run={run} fail={fail} say={say} />
    </details>}
  </li>;
}

type Load = { kind: "loading" } | { kind: "ready"; sites: DevkitSite[] } | { kind: "problem"; outcome: DevkitFailure };

function SitesList() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void readDevkitSites(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setLoad(result.kind === "ok" ? { kind: "ready", sites: result.value } : { kind: "problem", outcome: result });
    });
    return () => controller.abort();
  }, [attempt]);

  if (load.kind === "loading") return <p role="status">배포키트 상태를 불러오고 있어요.</p>;
  if (load.kind === "problem") return <div className={styles.stack}>
    <Callout tone="warning" title="배포키트 상태를 불러오지 못했어요"><p>{devkitFailureText(load.outcome)}</p>
      {load.outcome.kind === "login" && <Link href="/admin/login?next=%2Fadmin%2Fdevkit">관리자 로그인</Link>}</Callout>
    {load.outcome.kind !== "login" && load.outcome.kind !== "forbidden" && <div>
      <Button variant="secondary" onClick={() => { setLoad({ kind: "loading" }); setAttempt(value => value + 1); }}>다시 불러오기</Button>
    </div>}
  </div>;
  const replace = (next: DevkitSite) =>
    setLoad(state => state.kind === "ready" ? { kind: "ready", sites: state.sites.map(item => item.kit === next.kit ? next : item) } : state);
  return <ul className={styles.cards}>{load.sites.map(site => <DevkitCard key={site.kit} site={site} onSite={replace} />)}</ul>;
}

export function DevkitSites() {
  const session = useSessionBoundary();
  if (session?.cleared) return null;
  return <SitesList key={session?.epoch ?? 0} />;
}
