import { type NextRequest, NextResponse } from "next/server";
import { requireApiUser, apiErrorResponse } from "@/src/lib/api/auth";
import {
  getHostSet,
  updateHostSet,
  deleteHostSet,
  setHostSetMembers,
} from "@/src/lib/models/host-sets";
import { domainError } from "@/src/lib/errors/domain-error";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  try {
    await requireApiUser(request);
    const set = await getHostSet(Number((await params).id));
    if (!set) throw domainError("hostSetNotFound", {}, { status: 404 });
    return NextResponse.json(set);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/** `hostIds`, when present, replaces the members. */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { userId } = await requireApiUser(request);
    const id = Number((await params).id);
    const body = await request.json().catch(() => ({}));
    let set = await updateHostSet(id, body, userId);
    if (Array.isArray(body.hostIds)) set = await setHostSetMembers(id, body.hostIds, userId);
    return NextResponse.json(set);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  try {
    const { userId } = await requireApiUser(request);
    await deleteHostSet(Number((await params).id), userId);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
