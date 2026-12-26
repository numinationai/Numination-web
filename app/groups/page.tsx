import { Suspense } from "react";
import { GroupsApp } from "./GroupsApp";
import styles from "./groups.module.css";

export default function GroupsPage() {
  return (
    <Suspense fallback={<main className={styles.centerState} aria-busy="true">Cargando chats grupales…</main>}>
      <GroupsApp />
    </Suspense>
  );
}
