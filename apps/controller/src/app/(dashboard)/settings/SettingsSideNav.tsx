"use client";

/** Settings takes over the rail rather than nesting a second; Back swaps the main menu in again. */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SideNav, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { ArrowLeft, DatabaseBackup, History, LayoutGrid, RadioTower } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode, Ref } from "react";
import {
  SETTINGS_GROUPS,
  SETTINGS_HUES,
  settingsGroupLabel,
  settingsSectionName,
} from "./sections";
import { ACCENTS } from "@/src/components/ui/accent";
import { storageKeysForSection } from "@/src/lib/settings/section-keys";

export default function SettingsSideNav({
  header,
  hasEntered,
  backRef,
  onBack,
  footer,
  stagedKeys,
}: {
  /** The dashboard rail's own, as the footer is. */
  header: ReactNode;
  /** Swapped in, rather than there when the page loaded: slides in. */
  hasEntered: boolean;
  backRef: Ref<HTMLElement>;
  /** Swaps the menu only; the page stays. */
  onBack: () => void;
  /** Reused from the dashboard rail so the two do not drift. */
  footer: ReactNode;
  /** Pending edits, so a section carrying one is marked. */
  stagedKeys: readonly string[];
}) {
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");
  const pathname = usePathname();
  const staged = new Set(stagedKeys);

  return (
    <SideNav
      header={header}
      // Pinned, so the way back stays put while the sections scroll.
      topContent={
        <div className="cpm-rail-switch">
          <SideNavItem
            ref={backRef}
            onClick={onBack}
            label={tCommon("back")}
            icon={<ArrowLeft />}
          />
        </div>
      }
      data-enter={hasEntered || undefined}
      footer={footer}
      data-testid="settings-rail"
    >
      <SideNavSection title={tNav("settings")} isHeaderHidden>
        <SideNavItem
          as={Link}
          href="/settings"
          label={tNav("overview")}
          icon={<LayoutGrid className={ACCENTS.gray.text} />}
          isSelected={pathname === "/settings"}
        />
        <SideNavItem
          as={Link}
          href="/settings/history"
          label={t("history.navLabel")}
          icon={<History className={ACCENTS.orange.text} />}
          isSelected={pathname === "/settings/history"}
        />
        <SideNavItem
          as={Link}
          href="/settings/backup"
          label={t("backup.navLabel")}
          icon={<DatabaseBackup className={ACCENTS.green.text} />}
          isSelected={pathname === "/settings/backup"}
        />
        <SideNavItem
          as={Link}
          href="/settings/audit-streaming"
          label={t("auditStreaming.navLabel")}
          icon={<RadioTower className={ACCENTS.purple.text} />}
          isSelected={pathname === "/settings/audit-streaming"}
        />
      </SideNavSection>

      {SETTINGS_GROUPS.map((group) => (
        <SideNavSection key={group.id} title={settingsGroupLabel(t, group)}>
          {group.items.map((item) => {
            // Keys are recorded per block, as the review sheet lists them.
            const isStaged = item.blocks.some((block) =>
              storageKeysForSection(block.id).some((key) => staged.has(key)),
            );
            return (
              <SideNavItem
                key={item.id}
                as={Link}
                href={`/settings/${item.id}`}
                label={settingsSectionName(t, item)}
                icon={<item.icon className={ACCENTS[SETTINGS_HUES[item.id] ?? "gray"].text} />}
                isSelected={pathname === `/settings/${item.id}`}
                // A description, not the name: "General staged" would stop matching by name.
                aria-description={isStaged ? t("homeStagedBadge") : undefined}
                endContent={isStaged ? <StagedDot /> : undefined}
              />
            );
          })}
        </SideNavSection>
      ))}
    </SideNav>
  );
}

/** A dot, not a count: the apply button already carries the number. */
function StagedDot() {
  return (
    // Visual only: the item's accessible description already says "staged".
    <span aria-hidden="true" className="block size-1.5 rounded-full bg-warning" />
  );
}
