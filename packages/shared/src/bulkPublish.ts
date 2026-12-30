export const BULK_PUBLISH_CONFIRM_THRESHOLD = 25;
export const BULK_PUBLISH_CONFIRM_WORD = "PUBLISH";
export const BULK_UNPUBLISH_CONFIRM_WORD = "UNPUBLISH";

export interface BulkPublishCounts {
  draftTotal: number;
  ready: number;
  notReady: number;
  missingPrice: number;
  priceNotAboveCost: number;
  missingImage: number;
  missingCategory: number;
  missingNameSku: number;
  activeTotal: number;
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
