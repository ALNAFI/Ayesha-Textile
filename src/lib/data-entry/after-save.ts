/** Client: make every view affected by a row save show fresh data on its next visit. */
import { refreshSyncedData } from "@/hooks/use-synced-data";
import { forgetCustomerDetail } from "@/lib/customers/detail-cache";
import { revalidateAppPages } from "@/lib/data-entry/revalidate-action";

export function afterRowSaved(fileId: string): void {
  // Customer page: drop the saved copy so it fetches the new balance.
  forgetCustomerDetail(fileId);
  // Dashboard + customer list: pull the new data now, in the background.
  void refreshSyncedData();
  // Pages kept in the router cache (files, file preview, data list).
  // Can fail on a page open across a deploy; those pages then refresh within 5 minutes.
  void revalidateAppPages().catch(() => undefined);
}
