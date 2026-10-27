"use server";

import { revalidatePath } from "next/cache";
import { requireCan } from "@/src/lib/users/permissions";
import {
  createHostSet,
  deleteHostSet,
  setHostSetMembers,
  updateHostSet,
} from "@/src/lib/models/host-sets";
import { setHostSetEnabled } from "@/src/lib/models/host-set-state";
import type { ActionResult } from "@/src/lib/errors/action-result";
import { runAction } from "@/src/lib/errors/run-action";

function fields(formData: FormData) {
  return {
    name: String(formData.get("name") ?? ""),
    description: formData.get("description") ? String(formData.get("description")) : null,
    hostIds: formData
      .getAll("hostId")
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0),
  };
}

async function admin() {
  return Number((await requireCan("hosts:write")).user.id);
}

export async function createHostSetAction(
  formData: FormData,
): Promise<ActionResult<{ id: number }>> {
  return runAction(async () => {
    const userId = await admin();
    const { hostIds, ...input } = fields(formData);
    const set = await createHostSet(input, userId);
    if (hostIds.length > 0) await setHostSetMembers(set.id, hostIds, userId);
    revalidatePath("/host-sets");
    return { id: set.id };
  });
}

export async function updateHostSetAction(id: number, formData: FormData): Promise<ActionResult> {
  return runAction(async () => {
    const userId = await admin();
    const { hostIds, ...input } = fields(formData);
    await updateHostSet(id, input, userId);
    await setHostSetMembers(id, hostIds, userId);
    revalidatePath("/host-sets");
  });
}

export async function deleteHostSetAction(id: number): Promise<ActionResult> {
  return runAction(async () => {
    await deleteHostSet(id, await admin());
    revalidatePath("/host-sets");
  });
}

export async function toggleHostSetAction(
  id: number,
  enabled: boolean,
): Promise<ActionResult<{ count: number }>> {
  return runAction(async () => {
    const count = await setHostSetEnabled(id, enabled, { userId: await admin() });
    revalidatePath("/host-sets");
    revalidatePath("/l4-proxy-hosts");
    return { count };
  });
}
