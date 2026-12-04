"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { InputGroup } from "@astryxdesign/core/InputGroup";
import { Selector } from "@astryxdesign/core/Selector";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/Stack";
import { useTranslations } from "next-intl";
import { AppDialog } from "@/components/ui/AppDialog";
import { Link } from "@astryxdesign/core/Link";
import {
  saveWafExclusionAction,
  trustedProxiesConfiguredAction,
} from "@/src/app/(dashboard)/waf/actions";
import {
  DASHBOARD_EXCLUSION_HOST_ID,
  ExclusionInputError,
  KEYED_TARGET_COLLECTIONS,
  MAX_EXCLUSION_PATHS,
  MAX_EXCLUSION_REASON,
  TARGET_COLLECTIONS,
  type TargetCollection,
  type WafExclusionPath,
  type WafExclusionPathType,
  normalizeExclusionClientIp,
  normalizeExclusionPathEntry,
  splitExclusionList,
  validateExclusionRuleId,
} from "@/src/lib/waf/exclusions";

/** What the dialog edits; `id` set edits a stored exclusion, unset creates one. */
export type ExclusionDraft = {
  id?: number;
  ruleIds: number[];
  proxyHostId: number | null;
  paths: WafExclusionPath[];
  target: string;
  clientIps: string[];
  reason: string;
};

export type HostOption = { id: number; name: string };

const ALL_HOSTS = "all";
const DASHBOARD = "dashboard";
const NO_TARGET = "none";

type PathRow = { key: number; type: WafExclusionPathType; value: string };

let nextPathKey = 0;
const pathRow = (path?: WafExclusionPath): PathRow => ({
  key: nextPathKey++,
  type: path?.type ?? "exact",
  value: path?.value ?? "",
});

/** The first entry that would be refused, and why; null when every entry is fine. */
function firstProblem(
  text: string,
  check: (value: string) => unknown,
): { value: string; code: string } | null {
  for (const value of splitExclusionList(text) as string[]) {
    try {
      check(value);
    } catch (error) {
      return { value, code: error instanceof ExclusionInputError ? error.code : "invalid" };
    }
  }
  return null;
}

function pathProblem(row: PathRow): string | null {
  try {
    normalizeExclusionPathEntry({ type: row.type, value: row.value });
    return null;
  } catch (error) {
    return error instanceof ExclusionInputError ? error.code : "invalid";
  }
}

function splitTarget(target: string): { collection: string; name: string } {
  const [collection, ...name] = target.split(":");
  return (TARGET_COLLECTIONS as readonly string[]).includes(collection)
    ? { collection, name: name.join(":") }
    : { collection: NO_TARGET, name: "" };
}

export function ExclusionDialog({
  draft,
  hosts,
  onClose,
  onSaved,
}: {
  /** Null keeps it closed. */
  draft: ExclusionDraft | null;
  hosts: readonly HostOption[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const t = useTranslations("waf");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const [ruleIds, setRuleIds] = useState("");
  const [scope, setScope] = useState(ALL_HOSTS);
  const [paths, setPaths] = useState<PathRow[]>([]);
  const [collection, setCollection] = useState(NO_TARGET);
  const [targetName, setTargetName] = useState("");
  const [clientIps, setClientIps] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Null until known, so nothing flashes while it loads.
  const [proxiesTrusted, setProxiesTrusted] = useState<boolean | null>(null);

  useEffect(() => {
    if (!draft) return;
    setRuleIds(draft.ruleIds.join(", "));
    setScope(
      draft.proxyHostId === null
        ? ALL_HOSTS
        : draft.proxyHostId === DASHBOARD_EXCLUSION_HOST_ID
          ? DASHBOARD
          : String(draft.proxyHostId),
    );
    setPaths(draft.paths.map(pathRow));
    const target = splitTarget(draft.target);
    setCollection(target.collection);
    setTargetName(target.name);
    setClientIps(draft.clientIps.join("\n"));
    setReason(draft.reason);
    setError(null);
  }, [draft]);

  const isOpen = draft !== null;
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    trustedProxiesConfiguredAction().then(
      (configured) => live && setProxiesTrusted(configured),
      () => live && setProxiesTrusted(null),
    );
    return () => {
      live = false;
    };
  }, [isOpen]);

  const variableDescriptions: Record<TargetCollection, string> = {
    ARGS: t("exclusionVariableArgs"),
    ARGS_GET: t("exclusionVariableArgsGet"),
    ARGS_POST: t("exclusionVariableArgsPost"),
    ARGS_NAMES: t("exclusionVariableArgsNames"),
    ARGS_GET_NAMES: t("exclusionVariableArgsGetNames"),
    ARGS_POST_NAMES: t("exclusionVariableArgsPostNames"),
    REQUEST_COOKIES: t("exclusionVariableCookies"),
    REQUEST_COOKIES_NAMES: t("exclusionVariableCookieNames"),
    REQUEST_HEADERS: t("exclusionVariableHeaders"),
    REQUEST_HEADERS_NAMES: t("exclusionVariableHeaderNames"),
    REQUEST_BODY: t("exclusionVariableBody"),
    REQUEST_URI: t("exclusionVariableUri"),
    REQUEST_URI_RAW: t("exclusionVariableUriRaw"),
    REQUEST_FILENAME: t("exclusionVariableFilename"),
    REQUEST_BASENAME: t("exclusionVariableBasename"),
    REQUEST_LINE: t("exclusionVariableLine"),
    QUERY_STRING: t("exclusionVariableQueryString"),
    FILES: t("exclusionVariableFiles"),
    FILES_NAMES: t("exclusionVariableFileNames"),
    XML: t("exclusionVariableXml"),
  };
  const pathTypeLabels: Record<WafExclusionPathType, string> = {
    exact: t("exclusionPathExact"),
    prefix: t("exclusionPathPrefix"),
    regex: t("exclusionPathRegex"),
  };
  const pathPlaceholders: Record<WafExclusionPathType, string> = {
    exact: "/api/upload",
    prefix: "/api/",
    regex: "^/api/v[0-9]+/(upload|import)$",
  };
  const pathError = (code: string) =>
    code === "wafExclusionPathRegexInvalid"
      ? tErrors("wafExclusionPathRegexInvalid")
      : tErrors("wafExclusionPathInvalid");

  const ruleProblem = useMemo(() => firstProblem(ruleIds, validateExclusionRuleId), [ruleIds]);
  const ruleCount = splitExclusionList(ruleIds).length;
  const ipProblem = useMemo(() => firstProblem(clientIps, normalizeExclusionClientIp), [clientIps]);
  const pathProblems = paths.map(pathProblem);
  const keyed = (KEYED_TARGET_COLLECTIONS as readonly string[]).includes(collection);
  const target =
    collection === NO_TARGET
      ? null
      : keyed && targetName.trim()
        ? `${collection}:${targetName.trim()}`
        : collection;
  const isInvalid =
    ruleCount === 0 ||
    ruleProblem !== null ||
    ipProblem !== null ||
    pathProblems.some(Boolean) ||
    reason.length > MAX_EXCLUSION_REASON;

  async function submit() {
    if (isInvalid) return;
    setSubmitting(true);
    setError(null);
    const result = await saveWafExclusionAction(draft?.id ?? null, {
      ruleIds: splitExclusionList(ruleIds) as string[],
      proxyHostId:
        scope === ALL_HOSTS
          ? null
          : scope === DASHBOARD
            ? DASHBOARD_EXCLUSION_HOST_ID
            : Number(scope),
      paths: paths
        .filter((row) => row.value.trim())
        .map((row) => ({ type: row.type, value: row.value.trim() })),
      target,
      clientIps: splitExclusionList(clientIps) as string[],
      reason: reason.trim(),
    });
    setSubmitting(false);
    if (result.status === "error") {
      setError(result.message ?? t("exclusionSaveFailed"));
      return;
    }
    onSaved(result.message ?? "");
  }

  const updatePath = (key: number, change: Partial<PathRow>) =>
    setPaths((rows) => rows.map((row) => (row.key === key ? { ...row, ...change } : row)));

  return (
    <AppDialog
      open={draft !== null}
      onClose={onClose}
      title={draft?.id ? t("exclusionEditTitle") : t("exclusionNewTitle")}
      maxWidth="lg"
      submitLabel={tCommon("save")}
      onSubmit={submit}
      isSubmitting={submitting}
      isSubmitDisabled={isInvalid}
    >
      <VStack gap={5}>
        {error && <Banner role="alert" status="error" title={error} />}
        <TextArea
          label={t("pluginRuleIds")}
          description={t("exclusionRuleIdsHelp")}
          placeholder="942100, 942200, 932130"
          value={ruleIds}
          onChange={setRuleIds}
          rows={2}
          isRequired
          hasSpellCheck={false}
          status={
            ruleProblem
              ? {
                  type: "error",
                  message:
                    ruleProblem.code === "wafExclusionRuleProtected"
                      ? t("exclusionRuleIdProtected", { value: ruleProblem.value })
                      : t("exclusionRuleIdNotValid", { value: ruleProblem.value }),
                }
              : undefined
          }
        />
        <Selector
          label={t("exclusionScope")}
          description={t("exclusionScopeHelp")}
          value={scope}
          onChange={(next) => setScope(next ?? ALL_HOSTS)}
          hasSearch={hosts.length > 8}
          options={[
            { value: ALL_HOSTS, label: t("exclusionAllHosts") },
            { value: DASHBOARD, label: t("exclusionDashboard") },
            ...hosts.map((host) => ({ value: String(host.id), label: host.name })),
          ]}
        />
        <VStack gap={2}>
          <VStack gap={1}>
            <Text type="body" size="sm" weight="semibold">
              {t("exclusionPaths")}
            </Text>
            <Text type="supporting">{t("exclusionPathsHelp")}</Text>
          </VStack>
          {paths.map((row, index) => {
            const problem = pathProblems[index];
            return (
              <InputGroup
                key={row.key}
                label={t("exclusionPathNumber", { number: index + 1 })}
                isLabelHidden
                status={
                  problem
                    ? {
                        type: "error",
                        message: pathError(problem),
                      }
                    : undefined
                }
              >
                <Selector
                  label={t("exclusionPathMatch")}
                  value={row.type}
                  width={150}
                  onChange={(next) => updatePath(row.key, { type: next as WafExclusionPathType })}
                  options={(["exact", "prefix", "regex"] as const).map((type) => ({
                    value: type,
                    label: pathTypeLabels[type],
                  }))}
                />
                <TextInput
                  label={t("exclusionPathValue")}
                  placeholder={pathPlaceholders[row.type]}
                  value={row.value}
                  onChange={(value) => updatePath(row.key, { value })}
                />
                <Button
                  variant="secondary"
                  icon={<Trash2 />}
                  isIconOnly
                  label={t("exclusionPathRemove", { number: index + 1 })}
                  onClick={() => setPaths((rows) => rows.filter((other) => other.key !== row.key))}
                />
              </InputGroup>
            );
          })}
          {paths.length === 0 && (
            <Text type="body" size="sm" color="secondary">
              {t("exclusionPathsNone")}
            </Text>
          )}
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus />}
            label={t("exclusionPathAdd")}
            isDisabled={paths.length >= MAX_EXCLUSION_PATHS}
            onClick={() => setPaths((rows) => [...rows, pathRow()])}
          />
        </VStack>
        <VStack gap={2}>
          <Selector
            label={t("exclusionTarget")}
            description={t("exclusionTargetHelp")}
            value={collection}
            onChange={(next) => setCollection(next ?? NO_TARGET)}
            hasSearch
            options={[
              {
                value: NO_TARGET,
                label: t("exclusionVariableNone"),
                description: t("exclusionVariableNoneHelp"),
              },
              ...TARGET_COLLECTIONS.map((name) => ({
                value: name,
                label: name,
                description: variableDescriptions[name],
              })),
            ]}
          />
          {keyed && (
            <TextInput
              label={tCommon("name")}
              description={t("exclusionVariableNameHelp", { collection })}
              placeholder={
                collection.startsWith("REQUEST_COOKIES")
                  ? "session_id"
                  : collection.startsWith("REQUEST_HEADERS")
                    ? "User-Agent"
                    : "content"
              }
              value={targetName}
              onChange={setTargetName}
              isOptional
            />
          )}
          {target && (
            <Text type="body" size="sm" color="secondary">
              {t("exclusionVariableSummary", { target })}
            </Text>
          )}
        </VStack>
        <TextArea
          label={t("exclusionClientIps")}
          description={t("exclusionClientIpsHelp")}
          placeholder={"203.0.113.7\n198.51.100.0/24\n2001:db8::/32"}
          value={clientIps}
          onChange={setClientIps}
          rows={3}
          isOptional
          hasSpellCheck={false}
          status={
            ipProblem
              ? {
                  type: "error",
                  message: t("exclusionClientIpNotValid", { value: ipProblem.value }),
                }
              : undefined
          }
        />
        {proxiesTrusted === false && splitExclusionList(clientIps).length > 0 && (
          <Banner
            role="status"
            status="warning"
            title={t("exclusionNoTrustedProxiesTitle")}
            description={t("exclusionNoTrustedProxiesDescription")}
            endContent={
              <Link href="/settings/network#trusted-proxies">{tCommon("configure")}</Link>
            }
          />
        )}
        <TextArea
          label={tCommon("reason")}
          placeholder={t("exclusionReasonPlaceholder")}
          value={reason}
          onChange={setReason}
          rows={5}
          maxLength={MAX_EXCLUSION_REASON}
          isOptional
        />
      </VStack>
    </AppDialog>
  );
}
