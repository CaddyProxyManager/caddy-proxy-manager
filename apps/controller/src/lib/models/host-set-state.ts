import { submitOrApply, type Submitter } from "../approvals";
import { domainError } from "../errors/domain-error";
import { hostSetMemberIds } from "./host-sets";

/**
 * Turns a whole set on or off through the L4 bulk path, so it is validated, audited, held for
 * approval and applied to Caddy once, exactly as selecting the same hosts would be.
 */
export async function setHostSetEnabled(
  id: number,
  enabled: boolean,
  submitter: Submitter,
): Promise<number> {
  const ids = await hostSetMemberIds(id);
  if (ids.length === 0) throw domainError("hostSetEmpty", {}, { status: 409 });
  return submitOrApply(submitter, {
    kind: "l4HostBulk",
    payload: { action: enabled ? "enable" : "disable", ids },
  });
}
