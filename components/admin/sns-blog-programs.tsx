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

export function programUrl(input: string, adminOrigin = "") {
  const url = URL.parse(input);
  if (!url || url.username || url.password) return "";
  // 관리자 자신의 주소는 받지 않는다(관리자 안에 관리자가 겹쳐 열리고, 아래 sandbox 격리도 풀린다).
  if (url.origin === adminOrigin) return "";
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.protocol === "https:" || (loopback && url.protocol === "http:") ? url.href : "";
}

/** vercel.app 주소끼리는 서로 다른 사이트라 탭 안에서 로그인 쿠키가 빠질 수 있다. */
export function loginMayFail(program: string, adminHost: string) {
  const host = URL.parse(program)?.hostname ?? "";
  return host !== adminHost && [host, adminHost].some((name) => name.endsWith(".vercel.app"));
}

// FRONT-SNS-ORIGINAL-EMBED-1216: 따로 설치한 원본 프로그램을 탭 안에 그대로 띄운다(원본 소스는 이 저장소에 없다).
// allow-top-navigation은 주지 않는다: 원본이 관리자 화면 자체를 다른 주소로 바꾸지 못하게 한다.
const frameSandbox = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";

const changeEvent = "sns-program-links-changed";
function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function ProgramCard({ id, title, account, opened }: { id: string; title: string; account: string; opened: boolean }) {
  const key = `dream:sns-program:${account}:${id}`;
  const href = useSyncExternalStore(subscribe, () => {
    try { return programUrl(localStorage.getItem(key) ?? "", window.location.origin); }
    catch { return ""; }
  }, () => "");
  const [feedback, setFeedback] = useState("");
  const [reload, setReload] = useState(0);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get("url") ?? "").trim();
    const target = raw && programUrl(raw, window.location.origin);
    if (raw && !target) {
      setFeedback("설치한 프로그램의 HTTPS 주소 또는 로컬 실행 주소를 입력해 주세요. 이 관리자 주소는 쓸 수 없어요.");
      return;
    }
    try {
      if (target) localStorage.setItem(key, target);
      else localStorage.removeItem(key);
      window.dispatchEvent(new Event(changeEvent));
      setFeedback(target ? "이 브라우저에 주소를 저장했어요." : "저장한 주소를 지웠어요.");
    } catch { setFeedback("이 브라우저에 주소를 저장할 수 없어요."); }
  }

  const form = <form onSubmit={save} className={styles.form}>
    <label>프로그램 주소
      <input name="url" type="url" key={href} defaultValue={href} maxLength={2048} placeholder="https:// 또는 http://localhost" />
    </label>
    <Button type="submit" size="sm" variant="secondary">주소 저장</Button>
  </form>;

  return <article className={styles.card}>
    <div className={styles.programHead}>
      <h2>{title}</h2>
      {href && <div className={styles.actions}>
        <Button type="button" size="sm" variant="secondary" onClick={() => setReload((count) => count + 1)}>화면 다시 불러오기<span className="sr-only"> ({title})</span></Button>
        <a className={styles.launch} href={href} target="_blank" rel="noopener noreferrer"><span className="sr-only">{title} </span>새 탭에서 열기</a>
      </div>}
    </div>
    {href ? <details className={styles.address}><summary>프로그램 주소 바꾸기</summary>{form}</details> : <>
      <p>설치한 프로그램의 주소를 저장하면 이 탭 안에서 바로 쓸 수 있어요. 주소는 이 브라우저에만 저장돼요.</p>
      {form}
    </>}
    <p role="status">{feedback}</p>
    {href && opened && <>
      {loginMayFail(href, window.location.hostname) && <p className={styles.notice}>이 주소는 관리자와 다른 사이트라서 탭 안에서 로그인이 풀릴 수 있어요. 그럴 때는 새 탭에서 열어 주세요. 같은 내 도메인 아래에 두면 탭 안에서도 쓸 수 있어요.</p>}
      <iframe key={`${href}#${reload}`} className={styles.frame} src={href} title={`${title} 화면`}
        sandbox={frameSandbox} allow="clipboard-write" referrerPolicy="no-referrer" />
      <p className={styles.hint}>화면이 열리지 않거나 로그인이 풀리면 새 탭에서 열어 주세요. 계정 연결처럼 다른 사이트 로그인이 필요한 단계도 새 탭에서 해 주세요.</p>
    </>}
  </article>;
}

export function SnsBlogPrograms({ account }: { account: string }) {
  const [selected, setSelected] = useState(0);
  // 한 번 연 탭만 원본을 불러오고, 다른 탭으로 가도 지우지 않는다(쓰던 글이 사라지지 않게).
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set([0]));
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  function select(index: number) {
    setSelected(index);
    setOpened((before) => before.has(index) ? before : new Set(before).add(index));
  }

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

  return <div className={`${styles.page} ${styles.wide}`}>
    <h1>SNS/블로그</h1>
    <p>따로 설치한 포스팅 자동화 프로그램을 탭 안에서 그대로 쓸 수 있어요.</p>
    <div className={styles.tabs} role="tablist" aria-label="포스팅 플랫폼">
      {programs.map((program, index) => <button type="button" role="tab" key={program.id}
        id={`sns-tab-${program.id}`} aria-controls={`sns-panel-${program.id}`}
        aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
        ref={(node) => { tabs.current[index] = node; }}
        onClick={() => select(index)} onKeyDown={(event) => moveTab(event, index)}>{program.label}</button>)}
    </div>
    {programs.map((program, index) => <section role="tabpanel" key={program.id}
      id={`sns-panel-${program.id}`} aria-labelledby={`sns-tab-${program.id}`} hidden={selected !== index}>
      <ProgramCard id={program.id} title={program.title} account={account} opened={opened.has(index)} />
    </section>)}
  </div>;
}
