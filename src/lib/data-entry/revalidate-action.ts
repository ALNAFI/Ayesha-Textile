"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth/session";

/**
 * Called after a row save. From a Server Action, revalidatePath also clears the
 * browser's router cache, so every page visited before (files list, file
 * preview, data list) loads fresh on its next visit instead of a 5-minute copy.
 */
export async function revalidateAppPages(): Promise<void> {
  if (!(await getSession())) return;
  revalidatePath("/", "layout");
}
