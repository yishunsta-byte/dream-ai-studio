"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import type { IconName } from "@/components/ui/Icon";
import { useSessionBoundary } from "@/components/auth/session-boundary";
import styles from "./admin.module.css";
import { apiPlatformLabel, contentManagementPath, snsBlogPath, snsPrograms, homeSectionId, imageAnalysisSection, imageShareSection, reviewSectionId, styleDnaPath } from "./admin-paths";
import { SnsBlogTabs } from "./sns-blog-tabs";

// 이전 이미지 북마크는 독립 Style DNA 화면으로, 상단 이미지 분석 메뉴는 관리자 본문의 작업실로 연결한다.
export const analysisPrograms = [
  { id: imageAnalysisSection, label: "이미지 분석", icon: "flask" },
  { id: "admin-music-analysis", label: "오디오 분석", icon: "clock" },
  { id: "admin-shorts-analysis", label: "영상 분석", icon: "play" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

const legacyImageIds = new Set<string>(["admin-style-dna", "admin-reference-analysis"]);
function isLegacyImageHash(hash: string) {
  try { return legacyImageIds.has(decodeURIComponent(hash.slice(1))); } catch { return false; }
}
const legacyOverviewHash = "#admin-overview";
export const analysisResultsSection = "admin-analysis-results";
export const accountSettingsId = "admin-account";
const apiIntegrationsId = "admin-api-integrations";
const analyzers = [
  { ...analysisPrograms[0], emoji: "🖼️" },
  { ...analysisPrograms[1], emoji: "🎧" },
  { ...analysisPrograms[2], emoji: "🎬" },
];
const work = [
  { id: "admin-project-list", label: "내 프로젝트", emoji: "📁" },
  { id: reviewSectionId, label: "완성본 검수·게시", emoji: "✅" },
];
const settings = [
  { id: accountSettingsId, label: apiPlatformLabel, emoji: "🔑" },
  { id: "admin-operations-availability", label: "운영 연결 범위", emoji: "🔗" },
  { id: "admin-manual", label: "사용매뉴얼", emoji: "📘" },
];
const groups = [
  { id: "work", label: "업무", emoji: "💼" },
  { id: "automation", label: "자동화", emoji: "⚡" },
  { id: "settings", label: "설정", emoji: "⚙️" },
] as const;
type NavGroup = typeof groups[number]["id"];

const sections = [...analyzers, ...work, ...settings, { id: homeSectionId }, { id: analysisResultsSection }, { id: imageShareSection }];

function subscribeLocation(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener("popstate", onChange);
  };
}

const defaultSection = () => homeSectionId;

const serverHash = () => "";
const browserHash = () => window.location.hash;

function sectionFromHash(hash: string) {
  try {
    const id = decodeURIComponent(hash.slice(1));
    if (id === apiIntegrationsId) return accountSettingsId;
    return sections.find((section) => section.id === id)?.id ?? defaultSection();
  } catch {
    return defaultSection();
  }
}

/** 지금 브라우저 주소가 가리키는 칸. 화면 첫 그림(서버 값 "" → 홈) 직후 효과에서 실제 칸을 확인할 때 쓴다. */
export function currentAdminSection() {
  return sectionFromHash(window.location.hash);
}

function focusSection(id: string) {
  const section = document.getElementById(id);
  const heading = id === imageAnalysisSection ? section : section?.querySelector<HTMLElement>("h2, h3") ?? section;
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "start" });
}

export function navigateAdminSection(id: string) {
  const oldURL = location.href;
  const hash = `#${id}`;
  if (location.hash === hash) {
    focusSection(id);
    return;
  }
  history.pushState(history.state, "", hash);
  window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
}

export function useAdminSection() {
  return sectionFromHash(useSyncExternalStore(subscribeLocation, browserHash, serverHash));
}

// 관리자 본문 밖 독립 화면(개발 문서 관리·배포키트 운영). 독립 화면에서는 해시 칸 링크에 "/admin"을 붙이고 칸 선택 표시를 끈다.
export type AdminStandalonePage = "dev-docs" | "sns-blog" | "contents";
export function AdminNavigation({ page }: { page?: AdminStandalonePage }) {
  const standalone = page !== undefined;
  const hash = useSyncExternalStore(subscribeLocation, browserHash, serverHash);
  const current = sectionFromHash(hash);
  const currentMenu = current === imageShareSection || current === analysisResultsSection ? reviewSectionId : current;
  const routeGroup = page === "sns-blog" || (!standalone && analyzers.some(({ id }) => id === currentMenu))
    ? "automation"
    : page === "contents" || (!standalone && work.some(({ id }) => id === currentMenu))
      ? "work"
      : page === "dev-docs" || (!standalone && settings.some(({ id }) => id === currentMenu))
        ? "settings"
        : "home";
  const route = `${page ?? ""}:${hash}`;
  const [expanded, setExpanded] = useState<{ route: string; group: NavGroup } | null>(null);
  const group = expanded?.route === route ? expanded.group : routeGroup;
  const visitedSection = useRef(false);
  const navigation = useRef<HTMLElement>(null);
  // P1-00 배정 2: 메뉴가 머리(ProtectedContent 밖)로 올라갔으므로, 세션이 확인되지 않은 동안(확인 중·오프라인·재확인 실패·계정 변경)
  // 공용 경계 상태로 메뉴도 본문처럼 hidden+inert로 막는다(표시·탭·클릭 차단). 새 안내는 만들지 않고, 메뉴에 있던 초점은
  // 본문 가림 안내(ProtectedContent의 [data-session-notice])로 옮겼다가 같은 계정이 다시 확인되면 그 메뉴 링크로 돌려준다.
  const session = useSessionBoundary();
  const shown = !session || session.view === "current";
  const parkedFocus = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const menu = navigation.current;
    if (!menu) return;
    const active = document.activeElement;
    if (!shown) {
      if (!(active instanceof HTMLElement) || !menu.contains(active)) return;
      parkedFocus.current = active;
      const notice = document.querySelector<HTMLElement>("[data-session-notice]");
      if (notice) notice.focus(); else active.blur();
      return;
    }
    const target = parkedFocus.current;
    parkedFocus.current = null;
    if (target?.isConnected && menu.contains(target) && (!active || active === document.body)) target.focus({ preventScroll: true });
  }, [shown]);

  useLayoutEffect(() => {
    const menu = navigation.current;
    const header = menu?.closest("header");
    const workspace = menu?.closest<HTMLElement>("[data-admin-workspace]");
    if (!menu || !header || !workspace) return;

    const viewport = window.visualViewport;
    let focusFrame = 0;
    let viewportHeight = window.innerHeight;
    let checkViewport = false;
    const revealFocusedControl = () => {
      focusFrame = 0;
      const resized = checkViewport;
      checkViewport = false;
      const element = document.activeElement;
      if (!(element instanceof HTMLElement) || !workspace.contains(element) || menu.contains(element)) return;
      const headerBounds = header.getBoundingClientRect();
      const target = element.getBoundingClientRect();
      const covered = menu.dataset.sticky === "true" && headerBounds.top <= 1 && target.top < headerBounds.bottom && target.bottom > headerBounds.top;
      if (covered || (resized && (target.top < 0 || target.bottom > viewportHeight))) {
        element.scrollIntoView({ block: "start", inline: "nearest" });
      }
    };
    const scheduleReveal = () => {
      if (!focusFrame) focusFrame = requestAnimationFrame(revealFocusedControl);
    };
    const updateOffset = () => {
      const height = Math.ceil(header.getBoundingClientRect().height);
      viewportHeight = Math.min(window.innerHeight, viewport?.height ?? window.innerHeight);
      // SNS/블로그는 탭 안에 프로그램 화면이 크게 떠서, 메뉴를 고정하면 그 위를 가린다.
      const sticky = page !== "sns-blog" && height > 0 && height <= viewportHeight / 2;
      menu.dataset.sticky = String(sticky);
      header.dataset.sticky = String(sticky);
      workspace.style.setProperty("--admin-nav-height", `${sticky ? height : 0}px`);
      checkViewport = true;
      scheduleReveal();
    };

    updateOffset();
    const observer = new ResizeObserver(updateOffset);
    observer.observe(header);
    window.addEventListener("resize", updateOffset);
    viewport?.addEventListener("resize", updateOffset);
    workspace.addEventListener("focusin", scheduleReveal);
    const followSectionLink = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      const id = link?.hash.slice(1);
      if (!id || (id !== apiIntegrationsId && !sections.some(section => section.id === id))) return;
      event.preventDefault();
      navigateAdminSection(id);
    };
    workspace.addEventListener("click", followSectionLink);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateOffset);
      viewport?.removeEventListener("resize", updateOffset);
      workspace.removeEventListener("focusin", scheduleReveal);
      workspace.removeEventListener("click", followSectionLink);
      cancelAnimationFrame(focusFrame);
      workspace.style.removeProperty("--admin-nav-height");
      delete menu.dataset.sticky;
      delete header.dataset.sticky;
    };
  }, [page]);

  useLayoutEffect(() => {
    const workspace = navigation.current?.closest("[data-admin-workspace]");
    const section = document.getElementById(current);
    if (standalone || !workspace || !section) return;
    workspace.setAttribute("data-admin-ready", "true");
    section.setAttribute("data-active-section", "true");
    return () => { section.removeAttribute("data-active-section"); };
  }, [current, standalone]);

  useLayoutEffect(() => {
    if (!standalone && isLegacyImageHash(hash)) window.location.replace(styleDnaPath);
  }, [standalone, hash]);

  useEffect(() => {
    if (standalone || isLegacyImageHash(hash)) return;
    if (hash === legacyOverviewHash) {
      history.replaceState(history.state, "", `#${current}`);
    }
    const destination = hash === `#${apiIntegrationsId}` ? apiIntegrationsId : current;
    if (hash && window.location.hash !== `#${destination}`) return;
    if (!hash && !visitedSection.current) return;
    visitedSection.current = true;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => focusSection(destination));
    });
    return () => cancelAnimationFrame(frame);
  }, [current, standalone, hash]);

  const sectionHref = (id: string) => `${standalone ? "/admin" : ""}#${id}`;
  function sectionLink({ id, label, emoji }: { id: string; label: string; emoji: string }, analysis = false) {
    return <li key={id}><a href={sectionHref(id)} aria-current={!standalone && id === currentMenu ? "location" : undefined}
      data-analysis={analysis || undefined}>
      <span className={styles.navEmoji} data-emoji={emoji} aria-hidden="true" />{label}
    </a></li>;
  }

  return <nav ref={navigation} className={styles.navigation} aria-label="관리 메뉴" hidden={!shown || undefined} inert={!shown || undefined}>
    <ul className={styles.primaryLinks} aria-label="운영 메뉴">
      <li><a href={sectionHref(homeSectionId)} aria-current={routeGroup === "home" ? "location" : undefined}
        onClick={() => setExpanded(null)}><span className={styles.navEmoji} data-emoji="🏠" aria-hidden="true" />홈</a></li>
      {groups.map(({ id, label, emoji }) => <li key={id}>
        <button type="button" className={styles.groupButton} aria-expanded={group === id}
          aria-controls={`admin-subnav-${id}`}
          onClick={() => setExpanded({ route, group: id })}>
          <span className={styles.navEmoji} data-emoji={emoji} aria-hidden="true" />{label}
        </button>
      </li>)}
    </ul>
    <div id="admin-subnav-automation" className={styles.secondaryLinks} hidden={group !== "automation"}>
      <div className={styles.navGroup}>
        <span className={styles.navGroupLabel}>분석 도구</span>
        <ul aria-label="분석 도구">{analyzers.map((entry) => sectionLink(entry, true))}</ul>
      </div>
      <div className={styles.navGroup}>
        <span className={styles.navGroupLabel}>SNS/블로그</span>
        {page === "sns-blog"
          ? <SnsBlogTabs />
          : <ul aria-label="SNS/블로그">{snsPrograms.map(({ id, label }) => <li key={id}>
            <Link href={`${snsBlogPath}?platform=${id}`} className={styles.snsNav} prefetch={false}>{label}</Link>
          </li>)}</ul>}
      </div>
    </div>
    <ul id="admin-subnav-work" className={styles.secondaryLinks} aria-label="업무 메뉴" hidden={group !== "work"}>
      {work.map((entry) => sectionLink(entry))}
      <li><Link href={contentManagementPath} aria-current={page === "contents" ? "page" : undefined} prefetch={false}>콘텐츠 관리</Link></li>
    </ul>
    <ul id="admin-subnav-settings" className={styles.secondaryLinks} aria-label="설정 메뉴" hidden={group !== "settings"}>
      {settings.map((entry) => sectionLink(entry))}
      <li><Link href="/admin/dev-docs" aria-current={page === "dev-docs" ? "page" : undefined} prefetch={false}>개발 문서 관리</Link></li>
    </ul>
  </nav>;
}
