import type { Metadata } from "next";
import Link from "next/link";
import { contentKinds, type GeneratedContent } from "@/lib/generated-content/contract";
import { contentPageSize, readPublishedContents } from "@/lib/generated-content/store";
import styles from "@/components/admin/admin-content-tools.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "공개 콘텐츠",
  description: "공개된 이미지, 음악, 영상을 감상하세요.",
  referrer: "no-referrer",
};

function ContentMedia({ item }: { item: GeneratedContent }) {
  const label = `${item.title} ${contentKinds[item.kind]}`;
  switch (item.kind) {
    case "image":
      // External media is loaded by the browser and does not use the image proxy.
      // eslint-disable-next-line @next/next/no-img-element
      return <img className={styles.media} src={item.media_url} alt={item.title} loading="lazy" referrerPolicy="no-referrer" />;
    case "music":
      return <audio className={styles.media} src={item.media_url} aria-label={label} controls preload="none" />;
    case "video":
      return <video className={styles.media} src={item.media_url} aria-label={label} controls playsInline preload="none" />;
  }
}

export default async function PublishedContentsPage({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const requested = Number((await searchParams).page);
  const page = Number.isInteger(requested) && requested > 0 && requested <= 10000 ? requested - 1 : 0;
  const items = await readPublishedContents(page);
  return <main id="main-content" className={styles.page}>
    {/* 공개 홈은 항상 새 문서로 연다(T-255-F1, 철회 즉시 반영). */}
    {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- 의도한 전체 문서 이동 */}
    <a href="/" className={styles.launch}>Dream AI Studio 홈</a>
    <h1>공개 콘텐츠</h1>
    {items === null && <p>콘텐츠 목록에 연결할 수 없어요. 잠시 뒤 다시 확인해 주세요.</p>}
    {items?.length === 0 && <p>{page === 0 ? "공개된 콘텐츠가 아직 없어요." : "이 페이지에 콘텐츠가 없어요."}</p>}
    <div className={styles.grid}>{items?.slice(0, contentPageSize).map((item) => <article key={item.id} className={styles.card}>
      <h2>{item.title}</h2>
      <p>{contentKinds[item.kind]}</p>
      <ContentMedia item={item} />
      {item.description && <p>{item.description}</p>}
    </article>)}</div>
    {(page > 0 || (items?.length ?? 0) > contentPageSize) && <nav className={styles.actions} aria-label="공개 콘텐츠 페이지">
      {page > 0 && <Link href={`/contents?page=${page}`} prefetch={false} className={styles.launch}>이전</Link>}
      <span>{page + 1}페이지</span>
      {(items?.length ?? 0) > contentPageSize && <Link href={`/contents?page=${page + 2}`} prefetch={false} className={styles.launch}>다음</Link>}
    </nav>}
  </main>;
}
