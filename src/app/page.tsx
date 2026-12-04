import { VaultWorkspace } from "@/components/VaultWorkspace";
import { DEMO_VAULT_ITEMS } from "@/data/demo-items";

export default function HomePage() {
  return <VaultWorkspace initialItems={DEMO_VAULT_ITEMS} />;
}
