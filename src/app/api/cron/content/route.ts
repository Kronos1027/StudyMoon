import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/db/admin";
import { generateBatchForTopic, selectTopicsForGeneration } from "@/lib/content/generate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Nightly content generation batch (doc section 8). Protected by CRON_SECRET
 * (GitHub Actions calls this every night). One invocation = one small batch
 * (keeps serverless execution short); the workflow repeats calls.
 */
export async function POST(request: NextRequest) {
  // Credentials in query parameters leak into access logs and URLs.
  // Require the exact Bearer header, as every scheduled workflow already uses.
  if (!process.env.CRON_SECRET ||
      request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "db_not_configured" }, { status: 503 });
  }

  const url = new URL(request.url);
  const topicsPerRun = parseBatchSize(url.searchParams.get("topics"), 2, 5);
  const perTopic = parseBatchSize(url.searchParams.get("perTopic"), 5, 10);
  if (topicsPerRun === null || perTopic === null) {
    return NextResponse.json({ ok: false, error: "invalid_batch_size" }, { status: 400 });
  }

  // Leave headroom before the workflow's 55-second client timeout.
  const signal = AbortSignal.timeout(42_000);
  let targets: Awaited<ReturnType<typeof selectTopicsForGeneration>>;
  try {
    targets = await selectTopicsForGeneration(topicsPerRun, 30, signal);
  } catch {
    return NextResponse.json({ ok: false, error: signal.aborted ? "batch_deadline" : "coverage_read_failed" }, { status: 503 });
  }
  if (signal.aborted) {
    return NextResponse.json({ ok: false, error: "batch_deadline" }, { status: 503 });
  }
  if (targets.length === 0) {
    return NextResponse.json({ ok: true, message: "banco já na meta de cobertura" });
  }

  const results = [];
  for (const target of targets) {
    if (signal.aborted) {
      results.push({ topic: target.topic_id, error: "batch_deadline" });
      break;
    }
    try {
      const stats = await generateBatchForTopic(
        target.topic_id,
        Math.min(perTopic, target.deficit),
        signal,
      );
      results.push(stats);
    } catch {
      results.push({
        topic: target.topic_id,
        error: signal.aborted ? "batch_deadline" : "batch_failed",
      });
    }
  }

  // A partial batch failure must fail the scheduled workflow visibly.
  // Previously ok:true was returned even after providers/database errors.
  const hasErrors = results.some((result) => "error" in result);
  return NextResponse.json(
    { ok: !hasErrors, batches: results },
    { status: hasErrors ? 503 : 200 },
  );
}

function parseBatchSize(value: string | null, fallback: number, maximum: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const size = Number(value);
  return Number.isSafeInteger(size) && size >= 1 && size <= maximum ? size : null;
}
