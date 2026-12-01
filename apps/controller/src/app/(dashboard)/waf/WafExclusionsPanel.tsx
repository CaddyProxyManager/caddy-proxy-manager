"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, ShieldOff, Trash2 } from "lucide-react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { useTranslations } from "next-intl";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Timestamp } from "@/components/ui/Timestamp";
import { useEmptyValue } from "@/components/ui/empty-value";
import {
  ExclusionDialog,
  type ExclusionDraft,
  type HostOption,
} from "@/components/security/ExclusionDialog";
import type { WafExclusion } from "@/src/lib/models/waf-exclusions";
import { DASHBOARD_EXCLUSION_HOST_ID, type WafExclusionPath } from "@/src/lib/waf/exclusions";
import { deleteWafExclusionAction } from "./actions";

const BASE = "/waf/exclusions";
const NEW = "new";
/** Rule ids a row lists before it says how many more there are. */
const SHOWN_RULES = 4;

const NEW_EXCLUSION: ExclusionDraft = {
  ruleIds: [],
  proxyHostId: null,
  paths: [],
  target: "",
  clientIps: [],
  reason: "",
};

export function exclusionHref(uuid: string): string {
  return `${BASE}/${uuid}`;
}

/** What `/waf/exclusions/<uuid>` names: an exclusion, "new", or nothing. */
function selectedFromPath(path: string): string | null {
  if (!path.startsWith(`${BASE}/`)) return null;
  const segment = path.slice(BASE.length + 1).split("/")[0];
  if (!segment) return null;
  // A hand-typed `%E0` would throw here and take the page down; it names nothing anyway.
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function toDraft(row: WafExclusion): ExclusionDraft {
  return {
    id: row.id,
    ruleIds: row.ruleIds,
    proxyHostId: row.proxyHostId,
    paths: row.paths,
    target: row.target ?? "",
    clientIps: row.clientIps,
    reason: row.reason,
  };
}

export function WafExclusionsPanel({
  exclusions,
  hosts,
  ruleMessages,
  wafEnabled,
}: {
  exclusions: WafExclusion[];
  hosts: HostOption[];
  ruleMessages: Record<number, string | null>;
  wafEnabled: boolean;
}) {
  const t = useTranslations("waf");
  const tCommon = useTranslations("common");
  const emptyValue = useEmptyValue();
  const router = useRouter();
  const pathname = usePathname();
  // The dialog is client state behind its own URL, as tabs are, so opening it refetches nothing.
  const [selected, setSelected] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<WafExclusion | null>(null);

  // Opened after mount, so the server render and the first client render agree.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for the URL the page opened on
  useEffect(() => setSelected(selectedFromPath(pathname)), []);

  const navigate = useCallback((next: string | null) => {
    setSelected(next);
    const url = next ? exclusionHref(encodeURIComponent(next)) : BASE;
    if (url !== window.location.pathname) {
      // null, as useTabRoute writes it, so the router learns the path and a refresh keeps it.
      window.history.pushState(null, "", `${url}${window.location.search}`);
    }
  }, []);

  useEffect(() => {
    const onPop = () => setSelected(selectedFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const draft = useMemo((): ExclusionDraft | null => {
    if (selected === null) return null;
    if (selected === NEW) return NEW_EXCLUSION;
    const row = exclusions.find((exclusion) => exclusion.uuid === selected && !exclusion.mandatory);
    return row ? toDraft(row) : null;
  }, [selected, exclusions]);

  // A link to an exclusion since removed, or a built-in one, which is not editable.
  useEffect(() => {
    if (selected !== null && draft === null) {
      toast.error(t("exclusionNotFound"));
      navigate(null);
    }
  }, [selected, draft, navigate, t]);

  const pathText = (path: WafExclusionPath) =>
    path.type === "prefix"
      ? t("exclusionPathPrefixShort", { path: path.value })
      : path.type === "regex"
        ? t("exclusionPathRegexShort", { pattern: path.value })
        : path.value;

  const columns: Column<WafExclusion>[] = [
    {
      id: "rule",
      label: t("pluginRuleIds"),
      render: (row) => {
        const shown = row.ruleIds.slice(0, SHOWN_RULES).join(", ");
        const more = row.ruleIds.length - SHOWN_RULES;
        const label = more > 0 ? t("exclusionRulesMore", { rules: shown, count: more }) : shown;
        return (
          <VStack gap={0}>
            {row.mandatory ? (
              <Text type="code" size="sm" weight="semibold">
                {label}
              </Text>
            ) : (
              <Link
                href={exclusionHref(row.uuid)}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
                    return;
                  event.preventDefault();
                  navigate(row.uuid);
                }}
              >
                <Text type="code" size="sm" weight="semibold">
                  {label}
                </Text>
              </Link>
            )}
            <Text type="body" size="sm" color="secondary" maxLines={1}>
              {row.ruleIds.length === 1
                ? (ruleMessages[row.ruleIds[0]] ?? t("noRuleDescription"))
                : t("exclusionRuleCount", { count: row.ruleIds.length })}
            </Text>
          </VStack>
        );
      },
    },
    {
      id: "scope",
      label: t("exclusionScope"),
      render: (row) =>
        row.proxyHostId === null ? (
          <Badge label={t("exclusionAllHosts")} />
        ) : row.proxyHostId === DASHBOARD_EXCLUSION_HOST_ID ? (
          <Badge label={t("exclusionDashboard")} />
        ) : (
          <Text type="body" size="sm">
            {row.hostName ?? emptyValue}
          </Text>
        ),
    },
    {
      id: "where",
      label: t("exclusionWhere"),
      render: (row) =>
        row.paths.length > 0 || row.target || row.clientIps.length > 0 ? (
          <VStack gap={0}>
            {row.paths.map((path) => (
              <Text key={`${path.type}:${path.value}`} type="code" size="sm" maxLines={1}>
                {pathText(path)}
              </Text>
            ))}
            {row.target && (
              <Text type="code" size="sm" color="secondary">
                {row.target}
              </Text>
            )}
            {row.clientIps.length > 0 && (
              <Text type="code" size="sm" color="secondary" maxLines={2}>
                {t("exclusionFromClient", { range: row.clientIps.join(", ") })}
              </Text>
            )}
          </VStack>
        ) : (
          <Text type="body" size="sm" color="secondary">
            {t("exclusionEverywhere")}
          </Text>
        ),
    },
    {
      id: "reason",
      label: tCommon("reason"),
      render: (row) => (
        <VStack gap={0}>
          <Text type="body" size="sm" maxLines={2}>
            {row.mandatory ? t("exclusionBuiltInReason") : row.reason || emptyValue}
          </Text>
          {!row.mandatory && (
            <>
              <Text type="body" size="sm" color="secondary">
                {row.createdBy ? t("exclusionBy", { name: row.createdBy }) : t("exclusionMigrated")}
              </Text>
              <Text type="body" size="sm" color="secondary">
                <Timestamp value={row.updatedAt} />
              </Text>
            </>
          )}
        </VStack>
      ),
    },
    {
      id: "actions",
      label: tCommon("actions"),
      width: 140,
      align: "right",
      render: (row) =>
        row.mandatory ? (
          <Badge label={t("exclusionBuiltIn")} />
        ) : (
          <Button
            variant="destructive"
            size="sm"
            icon={<Trash2 />}
            label={tCommon("delete")}
            onClick={() => setDeleting(row)}
          />
        ),
    },
  ];

  return (
    <VStack gap={6}>
      <HStack justify="between" vAlign="start" gap={3} wrap="wrap">
        <VStack gap={1}>
          <Heading level={2}>{t("exclusions")}</Heading>
          <Text type="body" size="sm" color="secondary">
            {t("exclusionsDescription")}
          </Text>
        </VStack>
        <Button
          variant="primary"
          icon={<Plus />}
          label={tCommon("add")}
          onClick={() => navigate(NEW)}
        />
      </HStack>
      {!wafEnabled && (
        <Banner
          status="warning"
          title={t("exclusionsDisabledTitle")}
          description={t("exclusionsDisabledDescription")}
        />
      )}

      {exclusions.length === 0 ? (
        <EmptyState
          icon={<ShieldOff />}
          title={t("exclusionsEmptyTitle")}
          description={t("exclusionsEmptyDescription")}
        />
      ) : (
        <DataTable
          columns={columns}
          data={exclusions}
          keyField="id"
          onRowClick={(row) => {
            if (!row.mandatory) navigate(row.uuid);
          }}
          hasOpenButton={false}
        />
      )}

      <ExclusionDialog
        draft={draft}
        hosts={hosts}
        onClose={() => navigate(null)}
        onSaved={(message) => {
          navigate(null);
          toast.success(message);
          router.refresh();
        }}
      />

      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("exclusionDelete")}
        description={
          deleting ? t("exclusionDeleteConfirm", { rules: deleting.ruleIds.join(", ") }) : ""
        }
        actionLabel={tCommon("delete")}
        onAction={async () => {
          if (!deleting) return;
          const result = await deleteWafExclusionAction(deleting.id);
          setDeleting(null);
          if (result.status === "error") {
            toast.error(result.message);
            return;
          }
          toast.success(result.message);
          router.refresh();
        }}
      />
    </VStack>
  );
}
