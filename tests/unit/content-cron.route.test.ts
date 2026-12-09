import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSupabaseAdmin: vi.fn(),
  selectTopicsForGeneration: vi.fn(),
  generateBatchForTopic: vi.fn(),
}));
vi.mock("@/lib/db/admin", () => ({ getSupabaseAdmin: mocks.getSupabaseAdmin }));
vi.mock("@/lib/content/generate", () => mocks);
import { POST } from "@/app/api/cron/content/route";

function request(query = "", auth = "Bearer fake-cron-key") {
  return new NextRequest("https://example.com/api/cron/content" + query, {
    method: "POST",
    headers: { authorization: auth },
  });
}

describe("nightly content endpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("CRON_SECRET", "fake-cron-key");
    mocks.getSupabaseAdmin.mockReturnValue({});
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects unauthorized requests without contacting the database", async () => {
    expect((await POST(request("", ""))).status).toBe(401);
    expect(mocks.getSupabaseAdmin).not.toHaveBeenCalled();
  });

  it.each(["?topics=NaN", "?topics=1.5", "?topics=6", "?perTopic=0", "?perTopic=Infinity"])(
    "rejects invalid batch parameters: %s",
    async (query) => {
      expect((await POST(request(query))).status).toBe(400);
      expect(mocks.selectTopicsForGeneration).not.toHaveBeenCalled();
    },
  );

  it("does not describe a failed coverage read as a completed goal", async () => {
    mocks.selectTopicsForGeneration.mockRejectedValue(new Error("internal DB details"));
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "coverage_read_failed" });
  });

  it("returns success when coverage is already complete", async () => {
    mocks.selectTopicsForGeneration.mockResolvedValue([]);
    expect((await POST(request())).status).toBe(200);
    expect(mocks.generateBatchForTopic).not.toHaveBeenCalled();
  });

  it("caps each batch at the remaining deficit and reports partial failures", async () => {
    mocks.selectTopicsForGeneration.mockResolvedValue([
      { topic_id: "a", deficit: 2 },
      { topic_id: "b", deficit: 20 },
    ]);
    mocks.generateBatchForTopic
      .mockResolvedValueOnce({ topic: "a", generated: 2, validated: 2, rejected: [] })
      .mockResolvedValueOnce({
        topic: "b", generated: 5, validated: 1, rejected: [], error: "question_write_failed",
      });
    const response = await POST(request());
    expect(response.status).toBe(503);
    const [[first, firstCount, signal], [second, secondCount, nextSignal]] = mocks.generateBatchForTopic.mock.calls;
    expect([first, firstCount, second, secondCount]).toEqual(["a", 2, "b", 5]);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(nextSignal).toBe(signal);
    expect(await response.json()).toMatchObject({
      ok: false, batches: [{ validated: 2 }, { validated: 1, error: "question_write_failed" }],
    });
  });
});
