import Image from "next/image";
import Link from "next/link";

import styles from "@/components/site-footer.module.css";
import { DOCUMENTATION } from "@/lib/documentation";

const productLinks = [
  { href: "/explore", label: "Explore" },
  { href: "/profile", label: "Profile" },
  { href: "/developers/api-keys", label: "API keys" },
  { href: DOCUMENTATION.quickstart, label: "API docs" },
];

const informationLinks = [
  { href: "/privacy", label: "Privacy & settings" },
];

export function SiteFooter() {
  return (
    <footer
      className={`${styles.footer} page-width`}
      data-site-footer
      aria-label="Site footer"
    >
      <div className={styles.surface}>
        <section className={styles.brand}>
          <Link
            className={styles.brandLink}
            href="/"
            prefetch={false}
            aria-label="Programmable home"
          >
            <Image
              className={styles.mark}
              src="/brand/loop/programmable-loop-mark-header-warm-ivory-v1-1536.png"
              alt=""
              width={1168}
              height={1536}
              sizes="38px"
            />
            <span>Programmable</span>
          </Link>
          <p className={styles.copyright}>© 2026 Programmable</p>
        </section>

        <nav className={styles.column} aria-label="Product">
          <h2 className={styles.label}>Product</h2>
          <ul>
            {productLinks.map((link) => (
              <li key={link.href}>
                {link.href === DOCUMENTATION.quickstart ? (
                  <a href={link.href}>{link.label}</a>
                ) : (
                  <Link href={link.href} prefetch={false}>{link.label}</Link>
                )}
              </li>
            ))}
          </ul>
        </nav>

        <nav className={styles.column} aria-label="Resources">
          <h2 className={styles.label}>Resources</h2>
          <ul>
            <li>
              <a
                href="https://discord.com/invite/programmable"
                target="_blank"
                rel="noreferrer"
                aria-label="Discord support (opens in a new tab)"
              >
                Discord support
              </a>
            </li>
          </ul>
        </nav>

        <section className={styles.risk}>
          <h2 className={styles.label}>Risk notice</h2>
          <p>
            Review the prepared transaction and confirm it with your wallet.
          </p>
          <nav className={styles.informationLinks} aria-label="Site information">
            {informationLinks.map((link) => (
              <Link key={link.href} href={link.href} prefetch={false}>
                {link.label}
              </Link>
            ))}
          </nav>
        </section>
      </div>
    </footer>
  );
}
