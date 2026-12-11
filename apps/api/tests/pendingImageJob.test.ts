import { describe, expect, it, vi } from "vitest";
import {
  createPendingImageJobController,
  type PendingImageJobRunOptions,
  type PendingImageJobSnapshot,
} from "../src/lib/pendingImageJob";
import {
  isRetriableImageFailureCode,
  type PendingImageRunSummary,
} from "../src/lib/pendingImageDownloader";

function summary(): PendingImageRunSummary {
  return {
    dryRun: false,
    productsConsidered: 1,
    productsDone: 1,
    productsFailed: 0,
    productsSkipped: 0,
    imagesSaved: 1,
    bytesWritten: 100,
    urlsFailed: 0,
    urlsPlanned: 1,
    failures: [],
    timings: [],
    stopped: null,
    durationMs: 1,
  };
}

async function waitFor(
  check: () => boolean,
  timeoutMs = 1000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (check()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  throw new Error("condition was not met in time");
}

describe("pending image job controller", () => {
  it("refuses a second start while a job is running", async () => {
    let finish: (() => void) | null = null;
    const run = vi.fn(
      (options: PendingImageJobRunOptions) =>
        new Promise<PendingImageRunSummary>((resolve) => {
          options.onStarted(2);
          finish = () => resolve(summary());
        }),
    );
    const lock = {
      tryAcquire: vi.fn(async () => true),
      release: vi.fn(async () => undefined),
    };
    const controller = createPendingImageJobController({ lock, run });

    const first = await controller.start({ adminId: "owner-1" });
    expect(first.started).toBe(true);

    const second = await controller.start({ adminId: "owner-2" });
    expect(second.started).toBe(false);
    expect(second.reason).toBe("running");
    expect(run).toHaveBeenCalledTimes(1);

    finish?.();
    await waitFor(() => !controller.getSnapshot().running);
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it("refuses to start when the database lock is held elsewhere", async () => {
    const run = vi.fn(async () => summary());
    const controller = createPendingImageJobController({
      lock: {
        tryAcquire: vi.fn(async () => false),
        release: vi.fn(async () => undefined),
      },
      run,
    });

    const result = await controller.start({ adminId: "owner-1" });

    expect(result.started).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it("queues one follow-up run when an import starts while running", async () => {
    let finish: (() => void) | null = null;
    let calls = 0;
    const run = vi.fn(
      (options: PendingImageJobRunOptions) => {
        calls += 1;

        if (calls === 1) {
          return new Promise<PendingImageRunSummary>((resolve) => {
            options.onStarted(1);
            finish = () => resolve(summary());
          });
        }

        options.onStarted(1);
        return Promise.resolve(summary());
      },
    );
    const controller = createPendingImageJobController({
      lock: {
        tryAcquire: vi.fn(async () => true),
        release: vi.fn(async () => undefined),
      },
      run,
    });

    await controller.start({ adminId: "owner-1" });
    const queued = await controller.start({
      adminId: "owner-1",
      queueIfRunning: true,
    });

    expect(queued.started).toBe(false);
    expect(controller.getSnapshot().queued).toBe(true);

    finish?.();
    await waitFor(() => run.mock.calls.length === 2);
    await waitFor(() => !controller.getSnapshot().running);
  });

  it("reports processed counts and saved images in its snapshot", async () => {
    const run = vi.fn(async (options: PendingImageJobRunOptions) => {
      options.onStarted(1);
      options.onProductFinished({
        productId: "p1",
        sku: "SKU-1",
        done: true,
        images: 2,
        failures: [],
        lowDisk: false,
      });
      return summary();
    });
    const controller = createPendingImageJobController({
      lock: {
        tryAcquire: vi.fn(async () => true),
        release: vi.fn(async () => undefined),
      },
      run,
    });

    await controller.start({ adminId: "owner-1" });
    await waitFor(() => !controller.getSnapshot().running);

    const snapshot: PendingImageJobSnapshot = controller.getSnapshot();
    expect(snapshot.processedProducts).toBe(1);
    expect(snapshot.imagesSaved).toBe(1);
    expect(snapshot.startedBy).toBe("owner-1");
  });
});

describe("isRetriableImageFailureCode", () => {
  it("only allows timeout, low disk and other failures to retry", () => {
    expect(isRetriableImageFailureCode("timeout")).toBe(true);
    expect(isRetriableImageFailureCode("low_disk")).toBe(true);
    expect(isRetriableImageFailureCode("other")).toBe(true);
    expect(isRetriableImageFailureCode("too_large")).toBe(false);
    expect(isRetriableImageFailureCode("not_an_image")).toBe(false);
    expect(isRetriableImageFailureCode("not_found")).toBe(false);
    expect(isRetriableImageFailureCode(null)).toBe(false);
  });
});
