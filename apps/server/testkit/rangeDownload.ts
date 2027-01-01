import { HttpClientResponse, type HttpClientRequest } from "effect/http";

/** Track live request scopes, including the initial range while its body is being read. */
export function rangeDownloadFixture(bytes: Buffer) {
  const ranges: string[] = [];
  const live = new Set<AbortSignal>();
  let peak = 0;
  const respond = (request: HttpClientRequest.HttpClientRequest, signal: AbortSignal) => {
    const range = request.headers.range ?? "";
    const match = /^bytes=(\d+)-(\d+)$/u.exec(range);
    if (!match) throw new Error("Expected a bounded Range request.");
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), bytes.length - 1);
    ranges.push(range);
    live.add(signal);
    peak = Math.max(peak, live.size);
    signal.addEventListener("abort", () => live.delete(signal), { once: true });
    return HttpClientResponse.fromWeb(
      request,
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.subarray(start, end + 1));
            controller.close();
          },
        }),
        {
          status: 206,
          headers: { "content-range": `bytes ${start}-${end}/${bytes.length}` },
        },
      ),
    );
  };
  return { ranges, respond, live, peak: () => peak };
}
