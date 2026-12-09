import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { from, routeLlm, insert } = vi.hoisted(() => ({
  from: vi.fn(), routeLlm: vi.fn(), insert: vi.fn(),
}));
vi.mock("@/lib/db/admin", () => ({ getSupabaseAdmin: () => ({ from }) }));
vi.mock("@/lib/ai/router", () => ({ routeLlm }));
import { generateBatchForTopic, selectTopicsForGeneration } from "@/lib/content/generate";

const topic = { id: "a", slug: "phys-test", name: "Teste", level: 1, area_id: "area" };
const question = {
  difficulty: 800,
  context_md: "Um estudante acompanhou a velocidade de um ciclista.",
  statement_md: "Considerando as condições apresentadas, qual valor representa a velocidade média?",
  alternatives: ["A", "B", "C", "D", "E"].map((key, i) => ({ key, text: String(10 + i) })),
  answer_key: "A",
  explanation_md: "A razão entre a distância percorrida e o tempo vale dez.",
  hints: ["Divida a distância pelo tempo."],
  source: "Teste local",
  origin: "ai",
};

describe("content generation persistence", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    from.mockImplementation((table: string) => {
      if (table === "topics" || table === "areas") {
        return { select: () => ({ eq: () => ({ single: async () => ({
          data: table === "topics" ? topic : { name: "Física" }, error: null,
        }) }) }) };
      }
      return { insert };
    });
  });

  it("only counts writes accepted by the database", async () => {
    routeLlm
      .mockResolvedValueOnce({ text: JSON.stringify({ questions: [question, question] }) })
      .mockResolvedValue({ text: JSON.stringify({ answer_key: "A", reasoning: "Cálculo confirmado" }) });
    insert.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "internal details" } });
    await expect(generateBatchForTopic("a", 2)).resolves.toMatchObject({
      generated: 2, validated: 1, error: "question_write_failed",
    });
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it("does not treat an empty response as a successful generation", async () => {
    routeLlm.mockResolvedValue({ text: '{"questions":[]}' });
    await expect(generateBatchForTopic("a", 2)).resolves.toMatchObject({
      generated: 0, validated: 0, error: "generation_failed",
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it("does not publish drafts when verification is unavailable", async () => {
    routeLlm
      .mockResolvedValueOnce({ text: JSON.stringify({ questions: [question] }) })
      .mockRejectedValueOnce(new Error("provider offline"));
    insert.mockResolvedValueOnce({ error: null });
    await expect(generateBatchForTopic("a", 1)).resolves.toMatchObject({
      validated: 0, error: "verification_failed",
    });
    expect(insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "draft" }));
  });

  it("propagates a database error during coverage detection", async () => {
    from.mockReturnValue({ select: () => ({
      not: async () => ({ data: null, error: { message: "internal details" } }),
    }) });
    await expect(selectTopicsForGeneration(2, 30)).rejects.toThrow("topics_read_failed");
  });
});
