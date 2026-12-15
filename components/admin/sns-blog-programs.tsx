"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/primitives";
import styles from "./admin-content-tools.module.css";

const programs = [
  { id: "threads", label: "쓰레드", title: "Threads 포스팅 자동화" },
  { id: "instagram", label: "인스타", title: "인스타그램 포스팅 자동화" },
  { id: "naver-blog", label: "블로그", title: "네이버 블로그 포스팅 자동화" },
  { id: "tistory", label: "티스토리", title: "티스토리 포스팅 자동화" },
  { id: "wordpress", label: "워드프레스", title: "워드프레스 포스팅 자동화" },
];

function programUrl(input: string) {
  const url = URL.parse(input);
  if (!url || url.username || url.password) return "";
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.protocol === "https:" || (loopback && url.protocol === "http:") ? url.href : "";
}

const changeEvent = "sns-program-links-changed";
function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function ProgramCard({ id, title, account }: { id: string; title: string; account: string }) {
  const key = `dream:sns-program:${account}:${id}`;
  const href = useSyncExternalStore(subscribe, () => {
    try { return programUrl(localStorage.getItem(key) ?? ""); }
    catch { return ""; }
  }, () => "");
  const [feedback, setFeedback] = useState("");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get("url") ?? "").trim();
    const target = raw && programUrl(raw);
    if (raw && !target) {
      setFeedback("HTTPS 주소 또는 로컬 실행 주소를 입력해 주세요.");
      return;
    }
    try {
      if (target) localStorage.setItem(key, target);
      else localStorage.removeItem(key);
      window.dispatchEvent(new Event(changeEvent));
      setFeedback(target ? "이 브라우저에 주소를 저장했어요." : "저장한 주소를 지웠어요.");
    } catch { setFeedback("이 브라우저에 주소를 저장할 수 없어요."); }
  }

  return <article className={styles.card}>
    <h2>{title}</h2>
    {href && <a className={styles.launch} href={href} target="_blank" rel="noopener noreferrer"><span className="sr-only">{title} </span>프로그램 열기<span className="sr-only"> (새 탭)</span></a>}
    <form onSubmit={save} className={styles.form}>
      <label>프로그램 주소
        <input name="url" type="url" key={href} defaultValue={href} maxLength={2048} placeholder="https:// 또는 http://localhost" />
      </label>
      <Button type="submit" size="sm" variant="secondary">주소 저장</Button>
      <p role="status">{feedback}</p>
    </form>
  </article>;
}

export function SnsBlogPrograms({ account }: { account: string }) {
  const [selected, select] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, current: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (current + 1) % programs.length; break;
      case "ArrowLeft": next = (current + programs.length - 1) % programs.length; break;
      case "Home": next = 0; break;
      case "End": next = programs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    select(next);
    tabs.current[next]?.focus();
  }

  return <div className={styles.page}>
    <h1>SNS/블로그</h1>
    <p>사용 중인 포스팅 자동화 프로그램의 주소를 이 브라우저에 저장하고 새 탭에서 열 수 있어요.</p>
    <div className={styles.tabs} role="tablist" aria-label="포스팅 플랫폼">
      {programs.map((program, index) => <button type="button" role="tab" key={program.id}
        id={`sns-tab-${program.id}`} aria-controls={`sns-panel-${program.id}`}
        aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
        ref={(node) => { tabs.current[index] = node; }}
        onClick={() => select(index)} onKeyDown={(event) => moveTab(event, index)}>{program.label}</button>)}
    </div>
    {programs.map((program, index) => <section role="tabpanel" key={program.id}
      id={`sns-panel-${program.id}`} aria-labelledby={`sns-tab-${program.id}`} hidden={selected !== index}>
      <ProgramCard id={program.id} title={program.title} account={account} />
    </section>)}
  </div>;
}
