// 배포키트 종류·카탈로그(순수 자료). node 모듈을 가져오지 않아 화면(브라우저) 묶음에서도 안전하게 쓴다.
// 서버 백업 모듈(backup-bundle.ts)과 API 계약(devkit-contract.ts)이 모두 이 파일을 기준으로 삼는다.

export const DEVKIT_KITS = ["insta", "blog", "tistory", "threads"] as const;
export type DevkitKit = (typeof DEVKIT_KITS)[number];

export type DevkitCatalogEntry = {
  kit: DevkitKit;
  title: string;
  /** null이면 아직 배포 키트가 없다(스레드). */
  kitVersion: string | null;
  appVersion: string | null;
  /** 설치 확인 표(키트 kit.json의 checkTable). */
  checkTable: string | null;
  /** 받은 원본 ZIP SHA-256(devkit-scratch/kits-1210/originals.sha256). */
  zipSha256: string | null;
};

export const DEVKIT_CATALOG: Readonly<Record<DevkitKit, DevkitCatalogEntry>> = Object.freeze({
  insta: { kit: "insta", title: "인스타 포스팅 자동화", kitVersion: "v1.11", appVersion: "v1.74", checkTable: "insta_member_scheduler",
    zipSha256: "85169512871f5f109dc255e84d2e805be0f7326171aa2e4e930ba176cfbe9507" },
  blog: { kit: "blog", title: "블로그 포스팅 자동화", kitVersion: "v1.07", appVersion: "v1.87", checkTable: "newsblur_accounts",
    zipSha256: "fdb73b426e58614656291d0f3686635277d29ef20221e3fe540b730afc35c5d9" },
  tistory: { kit: "tistory", title: "티스토리 포스팅 자동화", kitVersion: "v1.01", appVersion: "v2.04", checkTable: "newsblur_accounts",
    zipSha256: "a13578a4317120936b52f6a43c31b1f5e38457836fae9ae2fae93468029a09a6" },
  threads: { kit: "threads", title: "스레드 포스팅 자동화", kitVersion: null, appVersion: null, checkTable: null, zipSha256: null },
});

export function isDevkitKit(value: unknown): value is DevkitKit {
  return typeof value === "string" && (DEVKIT_KITS as readonly string[]).includes(value);
}
