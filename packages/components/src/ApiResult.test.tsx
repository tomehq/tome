import { describe, it, expect, vi } from "vitest";
import { readResponse } from "./ApiResult.js";

describe("response previews", () => {
  it.each(["text/html", "image/svg+xml"])("makes %s downloads inert", async (type) => {
    const response = new Response("<script>alert(1)</script>", {
      headers: {
        "Content-Type": type,
        "Content-Disposition": "attachment",
      },
    });
    const result = await readResponse(response, Date.now());
    expect(result.file?.type).toBe("application/octet-stream");
    expect(await result.file?.text()).toBe("<script>alert(1)</script>");
  });
  it("keeps empty and mislabeled JSON responses readable", async () => {
    const empty = await readResponse(new Response(null, { status: 204 }), Date.now());
    expect(empty).toMatchObject({ status: 204, text: "", truncated: false });
    const text = await readResponse(
      new Response("Request failed", {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
      Date.now()
    );
    expect(text).toMatchObject({ status: 400, text: "Request failed" });
  });

  it("stops reading after the text preview limit", async () => {
    const cancel = vi.fn();
    const response = new Response(
      new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(65536).fill(97));
        },
        cancel,
      }),
      { headers: { "Content-Type": "text/plain" } }
    );
    const result = await readResponse(response, Date.now());
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(256 * 1024);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("returns a complete binary attachment or no file at all", async () => {
    const image = await readResponse(
      new Response(new Uint8Array([1, 2, 3]), {
        headers: { "Content-Type": "image/png" },
      }),
      Date.now()
    );
    expect(image.file?.type).toBe("image/png");
    expect(image.file?.size).toBe(3);
    expect(image.text).toBeUndefined();
    const large = await readResponse(
      new Response(new Uint8Array(8 * 1024 * 1024 + 1), {
        headers: { "Content-Type": "application/octet-stream" },
      }),
      Date.now()
    );
    expect(large.truncated).toBe(true);
    expect(large.file).toBeUndefined();
  });
});
