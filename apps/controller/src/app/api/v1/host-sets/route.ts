import { type NextRequest, NextResponse } from "next/server";
import { requireApiUser, apiErrorResponse } from "@/src/lib/api/auth";
import { listHostSets, createHostSet } from "@/src/lib/models/host-sets";

export async function GET(request: NextRequest) {
  try {
    await requireApiUser(request);
    return NextResponse.json(await listHostSets());
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const { userId } = await requireApiUser(request);
    const body = await request.json().catch(() => ({}));
    return NextResponse.json(await createHostSet(body, userId), { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
