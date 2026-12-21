"use client";

/** Opens beside the dashboard rail from its Settings row, on any page; only its items navigate. */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from "@astryxdesign/core/SideNav";
import { DatabaseBackup, History, LayoutGrid, RadioTower, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  SETTINGS_GROUPS,
  SETTINGS_HUES,
  settingsGroupLabel,
  settingsSectionName,
} from "./sections";
import { ACCENTS } from "@/src/components/ui/accent";
import { storageKeysForSection } from "@/src/lib/settings/section-keys";

/** What the rail's Settings row controls. */
export const SETTINGS_PANEL_ID = "settings-panel";

export default function SettingsSideNav({
  isAutoOpen,
  onClose,
  stagedKeys,
}: {
  /** Open because the page is a settings one, not by a click: globals.css hides that when narrow. */
  isAutoOpen: boolean;
  onClose: () => void;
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
      id={SETTINGS_PANEL_ID}
      aria-label={tNav("settings")}
      className="cpm-settings-panel"
      data-auto={isAutoOpen || undefined}
      data-testid="settings-rail"
      header={
        <SideNavHeading
          heading={tNav("settings")}
          headerEndContent={
            <IconButton
              variant="ghost"
              size="sm"
              label={tCommon("close")}
              icon={<X />}
              onClick={onClose}
            />
          }
        />
      }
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
