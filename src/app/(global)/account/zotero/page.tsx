import { ZoteroStorage } from "@/components/zotero/storage";
export default async function Page({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  return <ZoteroStorage page={Number((await searchParams).page)} />;
}
