// Smaller answers for whoever accepts them. The built files already have their
// compressed copies beside them, so this is for what is made on request.
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

/** Below this, the headers cost more than compression saves. */
const SMALL = 1024;
const TEXT = /^(application\/json|text\/(html|csv))\b/;

type Encoding = "br" | "gzip";

/** The first of `choices` that the `Accept-Encoding` header allows. */
export function acceptedEncoding(
  accept: string | undefined,
  choices: readonly Encoding[] = ["br", "gzip"],
): Encoding | undefined {
  const allowed = new Map(
    (accept ?? "").split(",").map((part) => {
      const [name = "", ...options] = part
        .trim()
        .toLowerCase()
        .split(/\s*;\s*/);
      const q = options.find((option) => option.startsWith("q="));
      return [name, q === undefined ? 1 : Number(q.slice(2))] as const;
    }),
  );
  return choices.find(
    (encoding) => (allowed.get(encoding) ?? allowed.get("*") ?? 0) > 0,
  );
}

const shrink = {
  // Quality 4 is about as quick as gzip and smaller.
  br: (body: Uint8Array) =>
    promisify(brotliCompress)(body, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    }),
  gzip: (body: Uint8Array) => promisify(gzip)(body),
};

/**
 * The same answer, compressed when that helps. A download is compressed as it
 * is written, since it may be larger than memory.
 */
export async function compressed(
  response: Response,
  accept: string | undefined,
): Promise<Response> {
  const headers = response.headers;
  if (
    !response.body ||
    response.status !== 200 ||
    headers.has("content-encoding") ||
    !TEXT.test(headers.get("content-type") ?? "")
  )
    return response;
  const sent = new Headers(headers);
  sent.append("Vary", "Accept-Encoding");
  const init = { status: response.status, headers: sent };
  if (headers.has("content-disposition")) {
    if (!acceptedEncoding(accept, ["gzip"]))
      return new Response(response.body, init);
    sent.set("Content-Encoding", "gzip");
    sent.delete("Content-Length");
    return new Response(
      response.body.pipeThrough(new CompressionStream("gzip")),
      init,
    );
  }
  const encoding = acceptedEncoding(accept);
  const body = new Uint8Array(await response.arrayBuffer());
  if (!encoding || body.length < SMALL) return new Response(body, init);
  sent.set("Content-Encoding", encoding);
  sent.delete("Content-Length");
  return new Response(new Uint8Array(await shrink[encoding](body)), init);
}
