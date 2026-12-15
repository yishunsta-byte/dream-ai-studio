"use client";

import { useEffect, useState } from "react";
import { useSessionBoundary } from "@/components/auth/session-boundary";
import { Icon } from "@/components/ui/Icon";
import { Button } from "@/components/ui/primitives";
import type { StyleDnaSummary } from "@/lib/reference-analysis/style-dna-contract";
import { analysisResultsSection, currentAdminSection, useAdminSection } from "./admin-navigation";
import { homeSectionId, styleDnaPath } from "./admin-paths";
import { readStyleDnaLibrary } from "./style-dna-client";
import hub from "./admin.module.css";
import styles from "./admin-operations-home.module.css";

const RECENT_LIMIT = 5;
const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
export type HomeLibrary = { kind: "loading" | "unavailable" | "denied" | "forbidden" | "failed" } | { kind: "ready"; items: StyleDnaSummary[] };

async function loadLibrary(signal: AbortSignal): Promise<HomeLibrary> {
  try {
    const outcome = await readStyleDnaLibrary(signal);
    if (outcome.kind === "ok") return { kind: "ready", items: [...outcome.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, RECENT_LIMIT) };
    if (outcome.kind === "login") return { kind: "denied" };
    if (outcome.kind === "forbidden") return { kind: "forbidden" };
    return { kind: outcome.kind };
  } catch { return { kind: "failed" }; }
}

function RecentRecords({ library, retry }: { library: HomeLibrary; retry: () => void }) {
  if (library.kind === "loading") return <p role="status" className={hub.note}>최근 이미지 분석 기록을 불러오고 있어요.</p>;
  if (library.kind === "unavailable") return <p className={hub.note}>이미지 분석 보관함에 연결할 수 없어요.</p>;
  if (library.kind === "forbidden") return <p className={hub.note}>이 계정에는 이미지 분석 기록을 볼 권한이 없어요. 운영 관리자에게 확인해 주세요.</p>;
  if (library.kind === "denied") return <p className={hub.note}>기록을 볼 수 없어요. 관리자 계정으로 다시 로그인해 주세요. <a className={hub.link} href="/admin/login">관리자 로그인</a></p>;
  if (library.kind === "failed") return <div className={styles.recordProblem}>
    <p className={hub.note}>최근 이미지 분석 기록을 불러오지 못했어요.</p>
    <Button type="button" variant="secondary" size="sm" onClick={retry}>다시 불러오기</Button>
  </div>;
  if (library.kind !== "ready") return null;
  if (library.items.length === 0) return <p className={hub.note}>아직 보관함에 저장한 이미지 분석 기록이 없어요.</p>;
  return <ul className={styles.records}>
    {library.items.map(item => <li key={item.id}>
      <a className={styles.record} href={styleDnaPath}>
        <span className={styles.recordText}>
          <strong>{item.title}</strong>
          <small>이미지 분석 · <time dateTime={item.createdAt}>{time.format(new Date(item.createdAt))}</time></small>
        </span>
        <span className={styles.recordState}>버전 {item.revision}</span>
        <Icon name="arrow" />
      </a>
    </li>)}
  </ul>;
}

function HomeData() {
  const [library, setLibrary] = useState<HomeLibrary>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  // FRONT-HOME-HYDRATION-1206: 첫 그림은 서버 값("")이라 홈으로 그려진다. #admin-image-analysis 같은 주소로 들어오면
  // 이 효과가 먼저 돌고 바로 다음 그림에서 홈이 닫혀, 서버까지 간 요청을 6ms 만에 취소했다(운영 실측, 보관함 읽기는 약 5초짜리).
  // 실제 주소가 홈이 아니면 읽지 않는다. 홈이 맞으면 예전과 같이 바로 읽는다.
  useEffect(() => {
    if (currentAdminSection() !== homeSectionId) return;
    const controller = new AbortController();
    void loadLibrary(controller.signal).then(next => { if (!controller.signal.aborted) setLibrary(next); });
    return () => controller.abort();
  }, [attempt]);
  return (
    <section className={styles.recent} aria-labelledby="admin-home-recent">
      <div className={styles.recentHead}>
        <h3 id="admin-home-recent">최근 분석 기록</h3>
        <a className={hub.link} href={`#${analysisResultsSection}`}>분석 결과 공개·게시 관리 <Icon name="arrow" /></a>
      </div>
      <div aria-live="polite"><RecentRecords library={library} retry={() => { setLibrary({ kind: "loading" }); setAttempt(value => value + 1); }} /></div>
      <p className={hub.note}>이미지 보관함의 최근 {RECENT_LIMIT}건까지 보여줘요. 오디오·영상 분석은 아직 기록을 저장하지 않아 여기에 나오지 않아요.</p>
    </section>
  );
}

export function AdminOperationsHome() {
  const section = useAdminSection();
  const session = useSessionBoundary();
  const active = section === homeSectionId && (!session || (!session.cleared && session.view === "current"));
  return <>
    <div className={styles.head}>
      <h2 id="admin-home-heading" tabIndex={-1}>관리자 운영 현황</h2>
      <p className={hub.note}>최근 이미지 분석 작업을 확인해요.</p>
    </div>
    {active && <HomeData key={session?.epoch ?? 0} />}
  </>;
}
