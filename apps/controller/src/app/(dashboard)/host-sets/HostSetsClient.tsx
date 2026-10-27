"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Layers, Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxList, CheckboxListItem } from "@astryxdesign/core/CheckboxList";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { NATIVE_REQUIRED } from "@/components/ui/native-input-attrs";
import { AppDialog } from "@/components/ui/AppDialog";
import { unwrap } from "@/src/lib/errors/action-result";
import type { HostSet } from "@/src/lib/models/host-sets";
import {
  createHostSetAction,
  deleteHostSetAction,
  toggleHostSetAction,
  updateHostSetAction,
} from "./actions";

type HostOption = {
  id: number;
  name: string;
  listenAddress: string;
  protocol: string;
  /** The set it is in now, if any. */
  setName: string | null;
};

export default function HostSetsClient({
  sets,
  hosts,
  canWrite,
}: {
  sets: HostSet[];
  hosts: HostOption[];
  canWrite: boolean;
}) {
  const t = useTranslations("hostSets");
  const tCommon = useTranslations("common");
  const tNav = useTranslations("nav");
  const router = useRouter();
  const [editing, setEditing] = useState<HostSet | "new" | null>(null);
  const [deleting, setDeleting] = useState<HostSet | null>(null);
  const [switching, setSwitching] = useState<HostSet | null>(null);
  const [notice, setNotice] = useState<{ status: "success" | "error"; text: string } | null>(null);

  async function toggle(set: HostSet, enabled: boolean) {
    try {
      const { count } = unwrap(await toggleHostSetAction(set.id, enabled));
      setNotice({
        status: "success",
        text: t(enabled ? "enabledMessage" : "disabledMessage", { count }),
      });
      router.refresh();
    } catch (error) {
      setNotice({ status: "error", text: error instanceof Error ? error.message : "" });
    }
  }

  return (
    <VStack gap={4} padding={4}>
      <HStack justify="between" vAlign="center" gap={2}>
        <VStack gap={1}>
          <Heading level={1}>{tNav("hostSets")}</Heading>
          <Text type="body" color="secondary">
            {t("description")}
          </Text>
        </VStack>
        {canWrite && (
          <Button
            variant="primary"
            size="lg"
            icon={<Plus />}
            label={tCommon("new")}
            onClick={() => setEditing("new")}
          />
        )}
      </HStack>

      {notice && (
        <Banner
          role={notice.status === "error" ? "alert" : "status"}
          status={notice.status}
          title={notice.text}
        />
      )}

      {sets.length === 0 ? (
        <EmptyState headingLevel={2} icon={<Layers />} title={t("empty")} />
      ) : (
        <List hasDividers>
          {sets.map((set) => {
            const on = set.members.filter((m) => m.enabled).length;
            return (
              <ListItem
                key={set.id}
                startContent={<Icon icon={Layers} size="sm" color="secondary" />}
                label={set.name}
                description={
                  set.members.length === 0
                    ? t("emptySet")
                    : [set.description, set.members.map((m) => m.name).join(", ")]
                        .filter(Boolean)
                        .join(" - ")
                }
                endContent={
                  <HStack gap={2} vAlign="center">
                    <Badge
                      label={t("state", { enabled: on, total: set.members.length })}
                      variant={on === 0 ? "neutral" : "info"}
                    />
                    {canWrite && (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Power />}
                          label={tCommon("enable")}
                          isDisabled={set.members.length === 0 || on === set.members.length}
                          onClick={() => toggle(set, true)}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<PowerOff />}
                          label={tCommon("disable")}
                          isDisabled={set.members.length === 0 || on === 0}
                          onClick={() => setSwitching(set)}
                        />
                        <IconButton
                          icon={<Pencil />}
                          label={tCommon("edit")}
                          onClick={() => setEditing(set)}
                        />
                        <IconButton
                          icon={<Trash2 />}
                          label={tCommon("delete")}
                          onClick={() => setDeleting(set)}
                        />
                      </>
                    )}
                  </HStack>
                }
              />
            );
          })}
        </List>
      )}

      {editing && (
        <HostSetDialog
          set={editing === "new" ? null : editing}
          hosts={hosts}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice({ status: "success", text: t(editing === "new" ? "created" : "updated") });
            router.refresh();
          }}
        />
      )}

      <AlertDialog
        isOpen={switching !== null}
        onOpenChange={(open) => !open && setSwitching(null)}
        title={tCommon("disable")}
        description={
          switching
            ? t("disableConfirm", { count: switching.members.length, name: switching.name })
            : ""
        }
        actionLabel={tCommon("disable")}
        onAction={async () => {
          const target = switching;
          setSwitching(null);
          if (target) await toggle(target, false);
        }}
      />

      <AlertDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={tCommon("delete")}
        description={deleting ? t("deleteConfirm", { name: deleting.name }) : ""}
        actionLabel={tCommon("delete")}
        onAction={async () => {
          const target = deleting;
          setDeleting(null);
          if (!target) return;
          const result = await deleteHostSetAction(target.id);
          setNotice(
            result.ok
              ? { status: "success", text: t("deleted") }
              : { status: "error", text: result.error },
          );
          router.refresh();
        }}
      />
    </VStack>
  );
}

function HostSetDialog({
  set,
  hosts,
  onClose,
  onSaved,
}: {
  set: HostSet | null;
  hosts: HostOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("hostSets");
  const tCommon = useTranslations("common");
  const [name, setName] = useState(set?.name ?? "");
  const [description, setDescription] = useState(set?.description ?? "");
  const [selected, setSelected] = useState<string[]>(set?.members.map((m) => String(m.id)) ?? []);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSubmitting(true);
    setError(null);
    const formData = new FormData();
    formData.set("name", name);
    formData.set("description", description);
    for (const id of selected) formData.append("hostId", id);
    const result = set
      ? await updateHostSetAction(set.id, formData)
      : await createHostSetAction(formData);
    setSubmitting(false);
    if (result.ok) onSaved();
    else setError(result.error);
  }

  return (
    <AppDialog
      open
      onClose={onClose}
      title={set ? t("editTitle") : t("new")}
      submitLabel={tCommon("save")}
      isSubmitting={submitting}
      isSubmitDisabled={name.trim() === ""}
      onSubmit={save}
    >
      <VStack gap={3}>
        {error && <Banner role="alert" status="error" title={error} />}
        <TextInput
          {...NATIVE_REQUIRED}
          label={tCommon("name")}
          value={name}
          onChange={setName}
          isRequired
          hasAutoFocus
        />
        <TextInput
          label={tCommon("description")}
          isOptional
          value={description}
          onChange={setDescription}
          placeholder={t("descriptionPlaceholder")}
        />
        <Text type="body" size="sm" weight="medium">
          {t("members")}
        </Text>
        {hosts.length === 0 ? (
          <Text type="body" size="sm" color="secondary">
            {t("noHostsToChoose")}
          </Text>
        ) : (
          <>
            <Text type="supporting" color="secondary">
              {t("membersHelp")}
            </Text>
            {/* Scroll cap: CheckboxList has no max-height of its own. */}
            <VStack isScrollable className="max-h-80">
              <CheckboxList
                label={t("members")}
                isLabelHidden
                hasDividers
                value={selected}
                onChange={setSelected}
              >
                {hosts.map((host) => (
                  <CheckboxListItem
                    key={host.id}
                    value={String(host.id)}
                    label={host.name}
                    description={`${host.protocol.toUpperCase()} ${host.listenAddress}`}
                    endContent={
                      host.setName && host.setName !== set?.name ? (
                        <Badge label={t("inOtherSet", { name: host.setName })} />
                      ) : undefined
                    }
                  />
                ))}
              </CheckboxList>
            </VStack>
          </>
        )}
      </VStack>
    </AppDialog>
  );
}
