import Link from "next/link";
import { AccountMenu } from "@/components/auth/account-menu";
import { BrandLogo } from "@/components/ui/brand-logo";
import { AdminNavigation } from "./admin-navigation";
import styles from "./admin.module.css";

export function AdminHeader({ email, devDocs = false }: { email: string; devDocs?: boolean }) {
  return <header className={styles.hubHeader}>
    <Link className={styles.brand} href="/admin"><BrandLogo markSize={30} /></Link>
    <AdminNavigation devDocs={devDocs} />
    <div className={styles.headerAccount}>
      <span className={styles.accountScope}>운영 관리자</span>
      <AccountMenu email={email} showEmailOnMobile />
    </div>
  </header>;
}
