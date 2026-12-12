import { ProtectedContent, SessionBoundary } from "@/components/auth/session-boundary";
import { AdminHeader } from "./admin-header";
import { DevkitSites } from "./admin-devkit-sites";
import { devkitConcurrencyNote } from "./devkit-messages";
import styles from "./admin-devkit.module.css";
import admin from "./admin.module.css";

// DEVKIT-ADMIN-FRONT-1210: 배포키트 운영 독립 화면(/admin/devkit). 개발 문서 관리와 같은 틀:
// 경계(SessionBoundary)를 열고, 헤더 바로 뒤 main 안을 ProtectedContent로 가린다. 키트 네 개는 카드로 나눈다.
export function AdminDevkit({ email }: { email: string }) {
  return <SessionBoundary account={email}><div className={admin.console}><div className={admin.workspace} data-admin-workspace>
    <AdminHeader email={email} page="devkit" />
    <main id="main-content" className="content"><ProtectedContent><div className={styles.page}>
      <h1>배포키트 운영</h1>
      <p className={styles.lead}>따로 설치한 인스타·블로그·티스토리·스레드 키트의 연결 상태를 확인하고, 키트 DB를 백업·복원해요.
        관리자 키는 서버가 암호화해 보관하고 화면에는 저장 여부만 보여요.</p>
      <p className={styles.note}>{devkitConcurrencyNote}</p>
      <DevkitSites />
    </div></ProtectedContent></main>
  </div></div></SessionBoundary>;
}
