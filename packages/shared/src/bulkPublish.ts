export const BULK_PUBLISH_CONFIRM_THRESHOLD = 25;
export const BULK_PUBLISH_CONFIRM_WORD = "PUBLISH";

export interface BulkPublishCounts {
  draftTotal: number;
  ready: number;
  notReady: number;
  missingPrice: number;
  missingImage: number;
  missingCategory: number;
  readyWithoutPhoto: number;
}

export interface BulkPublishBatchSummary {
  id: string;
  productCount: number;
  createdAt: Date;
  undone: boolean;
}

export interface BulkPublishPreview {
  counts: BulkPublishCounts;
  lastBatch: BulkPublishBatchSummary | null;
}
