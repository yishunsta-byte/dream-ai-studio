"use client";

import { useEffect, useId, useRef, useState } from "react";
import { classifyScenes, cloudScenesPath, scenesApiPath, writeGate, type ScenesRead } from "@/components/cloud/managed-scene-requests";
import {
  candidateDoneText, candidateMessages, classifyProjects, newCandidateRequestId, projectsPath, readPendingCandidate, sendCandidate, writePendingCandidate,
  type CandidateOutcome, type CandidateReply, type PendingCandidate, type ProjectsRead,
} from "@/components/admin/style-dna-scene-candidate-client";
import { Loader2, X } from "./icons";
import r from "./studio-refine.module.css";
import t from "./studio-test.module.css";

// P2-02 A2 '장면 후보로 등록' 패널(Backend 확정 DTO p2-02-a2-scene/report.md).
// 순서: 프로젝트 고르기 → 장면 고르기 → 비공개 자료 저장 동의 → '장면 후보로 등록'(이때만 POST 1회).
// 결과를 모르면 같은 요청 번호로만 다시 확인하고, 그동안 다른 장면·새 등록은 잠근다. 장면 선택은 바꾸지 않는다.
type Props = { recordId: string; testId: string; n: number; onClose: () => void };
type Notice = { tone: "status" | "alert"; text: string } | null;
type Done = { reply: CandidateReply; projectId: string; sceneLabel: string } | null;
const read = async (uri: string) => {
  try { const response = await fetch(uri, { credentials: "same-origin", cache: "no-store" }); return { status: response.status, body: await response.json().catch(() => null) }; }
  catch { return { status: 0, body: null }; }
};
const scenesText: Record<Exclude<ScenesRead["kind"], "ok">, string> = {
  missing: "그 프로젝트를 찾지 못했어요.", login: "로그인이 끝났어요. 다시 로그인해 주세요.", forbidden: "이 프로젝트의 장면을 볼 권한이 없어요.",
  unlinked: "장면 정보를 지금 불러올 수 없어요. 잠시 뒤 다시 불러와 주세요.", limit: "장면이 너무 많아 이 화면에서 고를 수 없어요.", failed: "장면 목록을 읽지 못했어요.",
};

// 운영판 classifyScenes는 프로젝트 번호를 받지 않는다(공통 파일은 바꾸지 않음): 합본처럼 다른 프로젝트의 장면 응답은 읽기 실패로 본다.
const scenesOf = (reply: { status: number; body: unknown }, project: string): ScenesRead => {
  const value = classifyScenes(reply.status, reply.body);
  return value.kind === "ok" && value.view.projectId !== project ? { kind: "failed" } : value;
};

export function StudioSceneCandidate({ recordId, testId, n, onClose }: Props) {
  const id = useId();
  const [pending, setPending] = useState<PendingCandidate | null>(() => typeof window === "undefined" ? null : readPendingCandidate(recordId, testId));
  const [projects, setProjects] = useState<ProjectsRead | null>(null);
  // 프로젝트 목록 다시 불러오기(Design msg_0693465f773d): 503·연결 실패 때만 단추를 보이고, 읽는 동안에는 눌러도 무시한다(초점 유지).
  // 처음 읽기와 다시 읽기는 같은 번호표를 써서, 늦게 온 응답이 최신 결과를 덮지 못하게 한다. 목록 GET만 하고 등록 상태는 건드리지 않는다.
  const projectsTicket = useRef(0);
  const [projectsReloading, setProjectsReloading] = useState(false);
  const projectField = useRef<HTMLSelectElement>(null);
  const projectRetry = useRef<HTMLButtonElement>(null);
  const projectLogin = useRef<HTMLParagraphElement>(null);
  // 장면 목록 다시 불러오기: 안내가 "잠시 뒤 다시 불러와 주세요"인 실패(unlinked·failed)에만 단추를 둔다. 같은 번호표(scenesTicket)를 써서
  // 다른 프로젝트로 바꾼 뒤 늦게 온 응답은 버린다. 성공하면 장면 칸, 또 실패하면 단추에 초점. 장면 GET만 하고 등록 상태는 그대로.
  const [scenesReloading, setScenesReloading] = useState(false);
  const sceneField = useRef<HTMLSelectElement>(null);
  const sceneRetry = useRef<HTMLButtonElement>(null);
  const sceneAlert = useRef<HTMLParagraphElement>(null);
  const sceneLocked = useRef<HTMLParagraphElement>(null);
  const sceneFocus = useRef(false);
  const projectFocus = useRef(false);
  // 결과를 모르는 요청을 되살리면 그 프로젝트·장면도 같이 되살린다(확인 뒤 같은 자리에서 이어 고를 수 있게)
  const [projectId, setProjectId] = useState(pending?.body.projectId ?? "");
  const [scenes, setScenes] = useState<ScenesRead | null>(null);
  const scenesTicket = useRef(0);
  const [sceneId, setSceneId] = useState(pending?.body.sceneId ?? "");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(() => pending ? { tone: "alert", text: unknownText } : null);
  const [done, setDone] = useState<Done>(null);
  // 같은 시험·장면에 이 탭이 내용을 모르는 다른 등록이 열려 있다(409 in_progress). 그 번호로는 보내지 않고 새 등록을 잠근다.
  const [blocked, setBlocked] = useState<{ sceneLabel: string } | null>(null);

  useEffect(() => {
    let live = true;
    const ticket = ++projectsTicket.current;
    read(projectsPath).then(reply => { if (live && ticket === projectsTicket.current) setProjects(classifyProjects(reply.status, reply.body)); });
    const held = readPendingCandidate(recordId, testId)?.body.projectId;
    if (held) { const ticket = ++scenesTicket.current; read(scenesApiPath(held)).then(reply => { if (live && ticket === scenesTicket.current) setScenes(scenesOf(reply, held)); }); }
    return () => { live = false; };
  }, [recordId, testId]);
  async function reloadProjects() {
    if (projectsReloading) return;
    const ticket = ++projectsTicket.current;
    setProjectsReloading(true);
    const reply = await read(projectsPath);
    if (ticket !== projectsTicket.current) return;
    projectFocus.current = true;
    setProjects(classifyProjects(reply.status, reply.body));
    setProjectsReloading(false);
  }
  // 다시 읽기가 끝난 뒤: 목록을 받았으면 프로젝트 칸으로, 또 실패했으면 다시 불러오기 단추에, 로그인이 끝났으면(401) 그 안내에 초점을 둔다
  // (단추가 사라져 초점이 패널 밖으로 빠지지 않게, Design msg_f45c7d9d3b90).
  useEffect(() => {
    if (!projectFocus.current || projectsReloading || projects === null) return;
    projectFocus.current = false;
    (projects.kind === "ok" ? projectField.current : projects.kind === "failed" ? projectRetry.current : projectLogin.current)?.focus();
  }, [projects, projectsReloading]);
  async function reloadScenes() {
    if (scenesReloading || !projectId) return;
    const project = projectId;
    const ticket = ++scenesTicket.current;
    setScenesReloading(true);
    const reply = await read(scenesApiPath(project));
    // 프로젝트를 바꾸면 그쪽 번호표가 앞서므로, 늦게 온 이 응답은 '읽는 중' 표시도 건드리지 않는다(Tester msg_661f101ebb8e).
    if (ticket !== scenesTicket.current) return;
    setScenesReloading(false);
    sceneFocus.current = true;
    setScenes(scenesOf(reply, project));
  }
  useEffect(() => {
    if (!sceneFocus.current || scenesReloading || scenes === null) return;
    sceneFocus.current = false;
    // 고를 수 있으면 장면 칸, 기획·단계 잠금이면 그 안내, 다시 불러올 수 있는 실패면 단추, 그 밖(401·403·404·한도)은 실패 안내(Design msg_7796092c05c2).
    const reloadable = scenes.kind === "unlinked" || scenes.kind === "failed";
    (scenes.kind === "ok" ? (writeGate(scenes.view) ? sceneField.current : sceneLocked.current) : reloadable ? sceneRetry.current : sceneAlert.current)?.focus();
  }, [scenes, scenesReloading]);
  const loadScenes = (project: string) => {
    // 새 요청마다 번호를 올려, 먼저 보낸 다른 프로젝트의 늦은 응답이 지금 고른 프로젝트 화면을 덮지 못하게 한다.
    const ticket = ++scenesTicket.current;
    // 다른 프로젝트의 다시 불러오기가 아직 안 끝났어도 새 프로젝트는 '읽는 중'이 아닌 상태로 시작한다.
    setScenesReloading(false); sceneFocus.current = false;
    setScenes(null); setSceneId(""); setAgree(false);
    if (!project) return;
    read(scenesApiPath(project)).then(reply => { if (ticket === scenesTicket.current) setScenes(scenesOf(reply, project)); });
  };
  // 목록·동의·등록은 지금 고른 프로젝트의 장면 응답으로만 한다(다른 프로젝트 응답은 없는 것으로 본다).
  const view = scenes?.kind === "ok" && scenes.view.projectId.toLowerCase() === projectId.toLowerCase() ? scenes.view : null;
  const open = view ? writeGate(view) : false;
  const scene = view?.scenes.find(item => item.id === sceneId);
  const projectTitle = projects?.kind === "ok" ? projects.projects.find(item => item.id === projectId)?.title ?? "" : "";
  const locked = busy || !!pending || !!blocked;
  const canSend = !locked && !!view && open && !!scene && agree;

  function settle(outcome: CandidateOutcome, sent: PendingCandidate) {
    if (outcome.kind === "unknown") { setPending(sent); setNotice({ tone: "alert", text: unknownText }); return; }
    // 열린 요청이 이 탭에서 보낸 바로 그 요청이면(번호 일치) 아직 처리 중일 뿐이다: 같은 번호·같은 본문으로만 다시 확인한다.
    if (outcome.kind === "in_progress" && outcome.requestId?.toLowerCase() === sent.body.requestId.toLowerCase()) {
      setPending(sent); setNotice({ tone: "alert", text: stillText }); return;
    }
    writePendingCandidate(recordId, testId, null); setPending(null);
    if (outcome.kind === "ok") {
      setDone({ reply: outcome.value, projectId: sent.body.projectId, sceneLabel: sent.sceneLabel });
      setNotice({ tone: "status", text: candidateDoneText(outcome.value, sent.sceneLabel) });
      setAgree(false);
      return;
    }
    if (outcome.kind === "login") { setNotice({ tone: "alert", text: "로그인이 끝나 등록하지 못했어요. 다시 로그인한 뒤 등록해 주세요." }); return; }
    if (outcome.kind === "in_progress") {
      setBlocked({ sceneLabel: sent.sceneLabel }); setAgree(false);
      setNotice({ tone: "alert", text: `${sent.sceneLabel}에 다른 곳에서 보낸 이 결과의 등록이 아직 처리 중이에요. 그 요청의 내용을 이 화면에서 확인할 수 없어서 새 등록을 잠가 두었어요. 잠시 뒤 '장면 목록 다시 확인'을 눌러 주세요.` });
      return;
    }
    setNotice({ tone: "alert", text: candidateMessages[outcome.code] });
    if (outcome.code === "stale_project_revision" || outcome.code === "conflict") loadScenes(sent.body.projectId);
  }
  async function submit() {
    if (!canSend || !view || !scene) return;
    const sent: PendingCandidate = { body: { requestId: newCandidateRequestId(), authorized: true, projectId: view.projectId, projectRevision: view.revision, sceneId: scene.id },
      sceneLabel: `장면 ${scene.position}`, projectTitle };
    writePendingCandidate(recordId, testId, sent);
    setBusy(true); setDone(null); setNotice({ tone: "status", text: "장면 후보로 등록하고 있어요…" });
    settle(await sendCandidate(recordId, testId, sent.body), sent);
    setBusy(false);
  }
  function release() {
    setBlocked(null); setNotice(null); setDone(null);
    if (projectId) loadScenes(projectId);
  }
  async function recheck() {
    if (!pending || busy) return;
    setBusy(true); setNotice({ tone: "status", text: "같은 요청으로 결과를 확인하고 있어요…" });
    settle(await sendCandidate(recordId, testId, pending.body), pending);
    setBusy(false);
  }

  return <section className={`${r.card} ${t.match}`} aria-label="장면 후보로 등록" data-scene-candidate={testId}>
    <div>
      <div className={t.cardHead}><h5>장면 후보로 등록 · {n}번 결과</h5>
        <button type="button" className={t.icon} aria-label="장면 후보 등록 닫기" onClick={onClose}><X size={16} /></button></div>
      <p className={t.matchNote}>이 결과 이미지를 프로젝트의 비공개 자료로 저장하고, 고른 장면의 새 후보 버전으로 올려요. 공개되지 않고, 장면에서 고른 결과도 바뀌지 않아요. 요금은 나가지 않아요.</p>

      {pending ? <p className={t.matchNote}>결과를 모르는 요청: {pending.projectTitle || "프로젝트"} · {pending.sceneLabel}. 확인될 때까지 다른 장면이나 새 등록은 잠가 두었어요.</p> : <>
        <label className={t.field}><span>프로젝트</span>
          <select ref={projectField} value={projectId} disabled={locked || projects?.kind !== "ok"} onChange={event => { setProjectId(event.target.value); setDone(null); setNotice(null); loadScenes(event.target.value); }}>
            <option value="">{projects === null ? "불러오는 중…" : projects.kind !== "ok" ? "목록을 읽지 못했어요" : projects.projects.length ? "프로젝트를 고르세요" : "장면 제작 프로젝트가 없어요"}</option>
            {projects?.kind === "ok" && projects.projects.map(item => <option key={item.id} value={item.id}>{item.title}{item.menuLabel ? ` · ${item.menuLabel}` : ""}</option>)}
          </select></label>
        {projects?.kind === "login" && <p ref={projectLogin} tabIndex={-1} className={t.error} role="alert">로그인이 끝났어요. 다시 로그인해 주세요.</p>}
        {projects?.kind === "failed" && <>
          <p className={t.error} role="alert">{projectsReloading ? "프로젝트 목록을 다시 불러오고 있어요…" : "프로젝트 목록을 불러오지 못했어요. 잠시 뒤 다시 불러와 주세요."}</p>
          <button ref={projectRetry} type="button" className={r.ghost} aria-disabled={projectsReloading} aria-busy={projectsReloading} onClick={() => void reloadProjects()}>
            {projectsReloading && <Loader2 size={14} className={r.spin} aria-hidden />}프로젝트 목록 다시 불러오기</button>
        </>}
        {projects?.kind === "ok" && projects.projects.length === 0 && <p className={t.matchNote}>쇼핑 쇼츠·주제 쇼츠처럼 장면 제작을 쓰는 프로젝트만 고를 수 있어요.</p>}
        {projectId && <label className={t.field}><span>장면</span>
          <select ref={sceneField} value={sceneId} disabled={locked || !view || !open} onChange={event => { setSceneId(event.target.value); setDone(null); }}>
            <option value="">{scenes === null ? "불러오는 중…" : !view ? "장면을 읽지 못했어요" : view.scenes.length ? "장면을 고르세요" : "장면이 없어요"}</option>
            {view?.scenes.map(item => <option key={item.id} value={item.id}>장면 {item.position}{item.selectedVersion ? ` · 지금 고른 결과 버전 ${item.selectedVersion.version}` : " · 고른 결과 없음"}</option>)}
          </select></label>}
        {scenes && scenes.kind !== "ok" && <p ref={sceneAlert} tabIndex={-1} className={t.error} role="alert">{scenesReloading ? "장면 목록을 다시 불러오고 있어요…" : scenesText[scenes.kind]}</p>}
        {scenes && (scenes.kind === "unlinked" || scenes.kind === "failed") && projectId && !locked &&
          <button ref={sceneRetry} type="button" className={r.ghost} aria-disabled={scenesReloading} aria-busy={scenesReloading} onClick={() => void reloadScenes()}>
            {scenesReloading && <Loader2 size={14} className={r.spin} aria-hidden />}장면 목록 다시 불러오기</button>}
        {view && !open && <p ref={sceneLocked} tabIndex={-1} className={t.error} role="alert">이 프로젝트는 지금 장면 후보를 올릴 수 없어요. 기획 승인과 장면 제작 단계(시작 전·진행 중)를 확인해 주세요.</p>}
        <label className={r.consent}><input type="checkbox" checked={agree} disabled={locked || !scene} onChange={event => setAgree(event.target.checked)} />
          <span>이 이미지를 {projectTitle || "고른 프로젝트"}의 비공개 자료로 저장하고 {scene ? `장면 ${scene.position}` : "고른 장면"}의 후보로 올리는 데 동의해요.</span></label>
      </>}
      {notice && <p className={notice.tone === "alert" ? t.error : t.matchNote} role={notice.tone} id={`${id}-notice`}>{notice.text}</p>}
      {done && <p className={t.matchNote}><a href={cloudScenesPath(done.projectId)}>{done.sceneLabel} 화면에서 보기</a></p>}
    </div>
    <div className={t.matchActions}>
      {blocked && !pending && <button type="button" className={r.ghost} onClick={release}>장면 목록 다시 확인</button>}
      {pending
        ? <button type="button" className={r.ghost} disabled={busy} onClick={recheck}>{busy && <Loader2 size={14} className={r.spin} aria-hidden />}결과 다시 확인</button>
        : <button type="button" className={r.primary} disabled={!canSend} onClick={submit}>{busy && <Loader2 size={14} className={r.spin} aria-hidden />}장면 후보로 등록</button>}
    </div>
  </section>;
}
const stillText = "보낸 등록이 아직 처리 중이에요. 이미 등록됐을 수 있어요. '결과 다시 확인'은 같은 요청을 다시 보내 확인해요(새로 만들지 않아요).";
const unknownText = "등록 요청의 결과를 확인하지 못했어요. 이미 등록됐을 수 있어요. '결과 다시 확인'은 같은 요청을 다시 보내 확인해요(새로 만들지 않아요).";
