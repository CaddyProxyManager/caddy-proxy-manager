import { type NextRequest, NextResponse } from "next/server";
import { requireApiUser, apiErrorResponse } from "@/src/lib/api/auth";
import { apiSubmitter } from "@/src/lib/approvals";
import { setHostSetEnabled } from "@/src/lib/models/host-set-state";
import { domainError } from "@/src/lib/errors/domain-error";

type Params = { params: Promise<{ id: string }> };

/** `{ "enabled": false }` turns every host in the set off in one apply; `true` turns them on. */
export async function PUT(request: NextRequest, { params }: Params) {
  try {
    const caller = await requireApiUser(request);
    const body = await request.json().catch(() => null);
    if (typeof body?.enabled !== "boolean")
      throw domainError("bulkRequestInvalid", {}, { status: 400 });
    const count = await setHostSetEnabled(
      Number((await params).id),
      body.enabled,
      apiSubmitter(caller),
    );
    return NextResponse.json({ count });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
