import Link from "next/link";
import { AccountMenu } from "@/components/auth/account-menu";
import { BrandLogo } from "@/components/ui/brand-logo";
import { AdminNavigation, type AdminStandalonePage } from "./admin-navigation";
import styles from "./admin.module.css";

export function AdminHeader({ email, page }: { email: string; page?: AdminStandalonePage }) {
  return <header className={styles.hubHeader}>
    <Link className={styles.brand} href="/admin"><BrandLogo markSize={30} /></Link>
    <AdminNavigation page={page} />
    <div className={styles.headerAccount}>
      <span className={styles.accountScope}>운영 관리자</span>
      <AccountMenu email={email} showEmailOnMobile />
    </div>
  </header>;
}
