// Loaded only by Playwright's Next server. Never pass a test key to a real Zotero library.
const original = globalThis.fetch;
const citation = {
  key: "ABCD2345",
  version: 1,
  data: { title: "Imported article", itemType: "journalArticle", DOI: "10.1234/abc" },
};
const note = {
  key: "NOTE2345",
  version: 2,
  data: { parentItem: citation.key, itemType: "note", note: "<p>Imported note</p>" },
};
const base = "/groups/321/items/";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname !== "api.zotero.org") return original(input, init);
  const request = new Request(input, init);
  const key = request.headers.get("Zotero-API-Key");
  if (key !== "fixture" && key !== "fixture-conflict") return new Response(null, { status: 403 });
  if (key === "fixture-conflict" && citation.version === 1) {
    citation.version = 3;
    citation.data.title = "Updated elsewhere";
  }
  if (url.pathname === base + citation.key + "/children") return Response.json([note]);
  const item = [citation, note].find((row) => url.pathname === base + row.key);
  if (!item) return new Response(null, { status: 404 });
  if (request.method === "PATCH") {
    if (request.headers.get("If-Unmodified-Since-Version") !== String(item.version))
      return new Response(null, { status: 412 });
    Object.assign(item.data, await request.json());
    item.version++;
    return new Response(null, { status: 204 });
  }
  return Response.json(item);
};
