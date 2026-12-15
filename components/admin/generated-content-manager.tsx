"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/primitives";
import { contentInput, contentKinds, type GeneratedContent } from "@/lib/generated-content/contract";
import styles from "./admin-content-tools.module.css";

const apiPath = "/api/admin/contents";
const errors: Record<number, string> = {
  400: "제목과 HTTPS 미디어 주소를 확인해 주세요.",
  401: "관리자 계정으로 다시 로그인해 주세요.",
  403: "콘텐츠를 관리할 권한이 없어요.",
  409: "다른 화면에서 먼저 바뀌었어요. 목록을 새로고침한 뒤 다시 진행해 주세요.",
  503: "콘텐츠 관리에 연결할 수 없어요. 잠시 뒤 다시 시도해 주세요.",
};

async function getContent<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error(errors[response.status] ?? "요청을 마치지 못했어요.");
  return response.json() as Promise<T>;
}

function focusConfirmation(element: HTMLElement | null) {
  element?.focus();
}

export function GeneratedContentManager() {
  const [listing, setListing] = useState<{ items: GeneratedContent[]; more: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<GeneratedContent | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [publishing, setPublishing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const writing = useRef(false);
  const editorHeading = useRef<HTMLHeadingElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getContent<{ items: GeneratedContent[]; more: boolean }>(`${apiPath}?page=${page}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setListing(data); })
      .catch((error: Error) => { if (!controller.signal.aborted) setProblem(error.message); });
    return () => controller.abort();
  }, [page, refresh]);

  function openEditor(item: GeneratedContent | null) {
    setEditing(item);
    requestId.current = null;
    setFormKey(value => value + 1);
    editorHeading.current?.focus();
  }

  async function mutate(method: "POST" | "PATCH" | "DELETE", payload: object, feedback: string, success?: () => void) {
    if (writing.current) return;
    writing.current = true;
    setPending(true);
    setProblem("");
    setNotice("");
    try {
      await getContent(apiPath, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      if (publishing || removing) listHeading.current?.focus();
      setPublishing(null);
      setRemoving(null);
      setNotice(feedback);
      setRefresh(value => value + 1);
      success?.();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "요청을 마치지 못했어요.");
    } finally {
      writing.current = false;
      setPending(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const id = editing?.id ?? (requestId.current ??= crypto.randomUUID());
    const parsed = contentInput.safeParse({ id, title: data.get("title"), description: data.get("description"), kind: data.get("kind"), media_url: data.get("media_url") });
    if (!parsed.success) {
      setProblem(errors[400]);
      return;
    }
    if (editing) {
      void mutate("PATCH", { ...parsed.data, action: "edit", revision: editing.revision }, "수정 내용을 비공개로 저장했어요.", () => openEditor(null));
    } else {
      void mutate("POST", parsed.data, "비공개 콘텐츠를 등록했어요.", () => {
        openEditor(null);
        setPage(0);
      });
    }
  }

  function moveTo(target: number) {
    setListing(null);
    setProblem("");
    setPage(target);
  }

  return <div className={styles.page}>
    <h1>콘텐츠 관리</h1>
    <p>생성한 파일의 직접 HTTPS 주소를 등록하세요. 공개로 전환한 항목은 공개 콘텐츠 페이지에 표시돼요.</p>
    <Link href="/contents" className={styles.launch}>공개 콘텐츠 페이지 보기</Link>
    <section className={styles.card}>
      <h2 ref={editorHeading} tabIndex={-1}>{editing ? "콘텐츠 수정" : "콘텐츠 등록"}</h2>
      <form key={formKey} className={styles.form} onSubmit={save}>
        <label>종류
          <select name="kind" defaultValue={editing?.kind ?? "image"} disabled={pending}>
            {Object.entries(contentKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>제목<input name="title" required maxLength={120} defaultValue={editing?.title} disabled={pending} /></label>
        <label>설명<textarea name="description" maxLength={1000} defaultValue={editing?.description} disabled={pending} /></label>
        <label>미디어 주소
          <input type="url" name="media_url" required maxLength={2048} defaultValue={editing?.media_url}
            placeholder="https://…" aria-describedby="content-url-note" disabled={pending} />
        </label>
        <p id="content-url-note">만료 기간이나 로그인 제한이 없는 파일 주소를 입력하세요.</p>
        {editing?.published && <p>수정 내용을 저장하면 비공개로 전환돼요. 확인 후 다시 공개할 수 있어요.</p>}
        <div className={styles.actions}>
          <Button type="submit" disabled={pending}>{editing?.published ? "수정하고 비공개로 전환" : editing ? "수정 저장" : "비공개로 등록"}</Button>
          {editing && <Button type="button" variant="secondary" disabled={pending} onClick={() => openEditor(null)}>수정 취소</Button>}
        </div>
      </form>
    </section>
    <div role="status">{notice}</div>
    {problem && <p role="alert">{problem}</p>}
    <div className={styles.actions}>
      <h2 ref={listHeading} tabIndex={-1}>등록한 콘텐츠</h2>
      <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => {
        setProblem("");
        setPublishing(null);
        setRemoving(null);
        setRefresh(value => value + 1);
      }}>목록 새로고침</Button>
    </div>
    {!listing && !problem && <p role="status">목록을 불러오는 중이에요.</p>}
    {listing?.items.length === 0 && <p>{page === 0 ? "등록한 콘텐츠가 없어요." : "이 페이지에 콘텐츠가 없어요."}</p>}
    <div className={styles.grid}>
      {listing?.items.map((item) => {
        const identity = { id: item.id, revision: item.revision };
        return <article className={styles.card} key={item.id}>
          <h3>{item.title}</h3>
          <p>{contentKinds[item.kind]} · {item.published ? "공개" : "비공개"}</p>
          {item.description && <p>{item.description}</p>}
          <a href={item.media_url} target="_blank" rel="noopener noreferrer" className={styles.launch}>미디어 파일 확인<span className="sr-only"> (새 탭)</span></a>
          <div className={styles.actions}>
            <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => openEditor(item)}>수정</Button>
            {item.published
              ? <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => void mutate("PATCH", { ...identity, action: "hide" }, "콘텐츠를 비공개로 바꿨어요.")}>비공개로 전환</Button>
              : <>
                <Button type="button" size="sm" disabled={pending} id={`publish-${item.id}`}
                  aria-expanded={publishing === item.id} aria-controls={publishing === item.id ? `publish-confirm-${item.id}` : undefined}
                  onClick={() => { setRemoving(null); setPublishing(item.id); }}>공개 설정</Button>
                <Button type="button" size="sm" variant="secondary" disabled={pending} id={`remove-${item.id}`}
                  aria-expanded={removing === item.id} aria-controls={removing === item.id ? `remove-confirm-${item.id}` : undefined}
                  onClick={() => { setPublishing(null); setRemoving(item.id); }}>삭제</Button>
              </>}
          </div>
          {!item.published && publishing === item.id && <form id={`publish-confirm-${item.id}`} className={styles.form} onSubmit={(event) => {
            event.preventDefault();
            if (new FormData(event.currentTarget).get("authorized") === "on") {
              void mutate("PATCH", { ...identity, action: "publish", authorized: true }, "공개 콘텐츠 페이지에 표시했어요.");
            }
          }}>
            <label className={styles.check}><input type="checkbox" name="authorized" required disabled={pending} ref={focusConfirmation} /> 이 콘텐츠를 웹에 공개할 권한이 있어요.</label>
            <div className={styles.actions}>
              <Button type="submit" size="sm" disabled={pending}>공개하기</Button>
              <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => {
                setPublishing(null);
                document.getElementById(`publish-${item.id}`)?.focus();
              }}>취소</Button>
            </div>
          </form>}
          {!item.published && removing === item.id && <div id={`remove-confirm-${item.id}`} className={styles.form}>
            <p tabIndex={-1} ref={focusConfirmation}>이 콘텐츠를 목록에서 삭제할까요?</p>
            <div className={styles.actions}>
              <Button type="button" size="sm" disabled={pending} onClick={() => void mutate("DELETE", identity, "목록에서 삭제했어요.", () => {
                if (editing?.id === item.id) openEditor(null);
              })}>등록 삭제</Button>
              <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => {
                setRemoving(null);
                document.getElementById(`remove-${item.id}`)?.focus();
              }}>취소</Button>
            </div>
          </div>}
        </article>;
      })}
    </div>
    {(page > 0 || listing?.more) && <nav className={styles.actions} aria-label="콘텐츠 목록 페이지">
      <Button type="button" size="sm" variant="secondary" disabled={pending || page === 0} onClick={() => moveTo(page - 1)}>이전</Button>
      <span>{page + 1}페이지</span>
      <Button type="button" size="sm" variant="secondary" disabled={pending || !listing?.more} onClick={() => moveTo(page + 1)}>다음</Button>
    </nav>}
  </div>;
}
