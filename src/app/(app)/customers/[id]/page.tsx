import type { Metadata } from "next";
import { CustomerDetailView } from "@/components/customers/CustomerDetailView";

type PageProps = {
  params: Promise<{ id: string }>;
};

// No Drive call here: the view shows the saved copy at once and checks Drive in
// the background, so opening a customer never waits on Google. The view sets
// the customer's name as the tab title.
export const metadata: Metadata = {
  title: "Customer",
};

export const dynamic = "force-dynamic";

export default async function CustomerDetailPage({ params }: PageProps) {
  const { id } = await params;
  return <CustomerDetailView key={id} fileId={id} />;
}
