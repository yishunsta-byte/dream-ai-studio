"use client";

import { createContext, useContext, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { snsPrograms } from "./admin-paths";
import styles from "./admin-content-tools.module.css";

type SnsTabState = {
  selected: number;
  opened: ReadonlySet<number>;
  select: (index: number) => void;
};

const SnsTabContext = createContext<SnsTabState | null>(null);

export function useSnsTab() {
  const state = useContext(SnsTabContext);
  if (!state) throw new Error("SNS tabs require their provider");
  return state;
}

export function SnsTabProvider({ platform, children }: { platform?: string; children: ReactNode }) {
  // 뒤로 가기로 다시 열리면 서버 값(platform)은 처음 연 탭이라, 지금 주소의 탭을 먼저 쓴다.
  const current = useSearchParams()?.get("platform") ?? platform;
  const initial = Math.max(0, snsPrograms.findIndex((program) => program.id === current));
  const [selected, setSelected] = useState(initial);
  // 열린 프로그램은 탭을 바꿔도 유지해 작성 중인 내용이 사라지지 않게 한다.
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set([initial]));

  function select(index: number) {
    setSelected(index);
    setOpened((before) => before.has(index) ? before : new Set(before).add(index));
    const url = new URL(window.location.href);
    url.searchParams.set("platform", snsPrograms[index].id);
    window.history.replaceState(window.history.state, "", url);
  }

  return <SnsTabContext.Provider value={{ selected, opened, select }}>{children}</SnsTabContext.Provider>;
}

export function SnsBlogTabs() {
  const { selected, select } = useSnsTab();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = snsPrograms.length;
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % count; break;
      case "ArrowLeft": next = (index + count - 1) % count; break;
      case "Home": next = 0; break;
      case "End": next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    select(next);
    tabs.current[next]?.focus();
  }

  return <div className={styles.tabs} role="tablist" aria-label="포스팅 플랫폼">
    {snsPrograms.map((program, index) => <button type="button" role="tab" key={program.id}
      id={`sns-tab-${program.id}`} aria-controls={`sns-panel-${program.id}`}
      aria-selected={selected === index} tabIndex={selected === index ? 0 : -1}
      ref={(node) => { tabs.current[index] = node; }}
      onClick={() => select(index)} onKeyDown={(event) => moveTab(event, index)}>{program.label}</button>)}
  </div>;
}
