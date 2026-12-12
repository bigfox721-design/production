import { createFileRoute } from "@tanstack/react-router";
import ZohoIntegration from "@/pages/ZohoIntegration";

export const Route = createFileRoute("/zoho-integration")({
  component: ZohoIntegration,
});
