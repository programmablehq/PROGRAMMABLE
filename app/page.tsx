import Link from "next/link";
import { DOCUMENTATION } from "@/lib/documentation";
import styles from "./custom-contracts-home.module.css";

export default function HomePage() {
  return (
    <section className={styles.hero} aria-labelledby="custom-contracts-title">
      <div className={styles.content}>
        <h1 id="custom-contracts-title">Custom contracts, launched by API</h1>
        <p>
          Submit your smart contracts for verification, prepare the deployment
          through the Programmable API, and sign it with your wallet.
        </p>
        <div className={styles.actions}>
          <Link className={styles.primary} href="/developers/api-keys" prefetch={false}>
            Get API keys
          </Link>
          <a className={styles.secondary} href={DOCUMENTATION.quickstart}>
            Read API docs
          </a>
        </div>
      </div>
    </section>
  );
}
