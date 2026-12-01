/** Inventory (Excel ledger) domain model. */

export type ColumnKey = 'seq' | 'barcode' | 'sku' | 'name' | 'unit' | 'qty' | 'notes' | 'image';

export interface SheetLayout {
  headerRow: number;
  /** 1-based column of each known header (absent when the sheet lacks it). */
  cols: Partial<Record<ColumnKey, number>>;
  dataStart: number;
  /** Title / "أعمال اليوم" separator rows – never written to. */
  separatorRows: number[];
  sheetName: string;
}

export type NameSource = 'excel' | 'sku' | 'family' | 'image' | 'web' | 'manual';

/** One WhatsApp message counted into a row (permanent, prevents double counting). */
export interface InvSource {
  msgId: string;
  chatId: string;
  sku: string;
  qty: number | null;
  caption: string;
  ts: number;
  /** Order of the message among messages with the same timestamp. */
  seq?: number;
  hash?: string;
  /** true when the message was linked to a quantity that was already in the sheet. */
  linkedOnly?: boolean;
}

export interface InvRow {
  id?: number;
  excelRow: number;
  seq?: string | number | null;
  barcode: string;
  sku: string;
  /** skuKey(sku) – indexed for merging. */
  skuKey: string;
  name: string;
  unit: string;
  qty: number | null;
  notes: string;
  nameSource?: NameSource;
  nameScore?: number;
  /** Thumbnail key in the invImages store. */
  imageKey?: string;
  /** Full-quality picture added by the user in the tool (invImages key). */
  fullImageKey?: string;
  /** The user set this row's picture in the tool: it replaces any picture of the row in Excel. */
  customImage?: boolean;
  /** The Excel file already contains a picture for this row. */
  excelHasImage: boolean;
  sources: InvSource[];
  origin: 'imported' | 'message' | 'manual';
  createdAt: number;
  updatedAt: number;
}

export type AlertType =
  | 'name-not-found'
  | 'name-suggested'
  | 'qty-missing'
  | 'qty-ambiguous'
  | 'possible-duplicate'
  | 'multiple-rows'
  | 'imported-mismatch'
  | 'changed'
  | 'excel-duplicate-sku'
  | 'external-change'
  | 'export-failed';

export interface InvAlert {
  id?: number;
  type: AlertType;
  status: 'open' | 'resolved';
  rowId?: number;
  msgId?: string;
  sku?: string;
  params: Record<string, string | number>;
  /** Contribution waiting for the user's decision. */
  pending?: InvSource;
  candidates?: number[];
  createdAt: number;
  resolvedAt?: number;
  resolution?: string;
}

export interface InvImage {
  key: string;
  bytes: ArrayBuffer;
  mime: string;
  width: number;
  height: number;
}

export interface CatalogEntry {
  key: string;
  sku: string;
  name: string;
  vector: number[];
}

export interface InventoryMeta {
  configured: boolean;
  fileName: string;
  layout: SheetLayout | null;
  /** SHA-256 of the last file we imported or wrote (external-change detection). */
  lastHash?: string;
  lastExportAt?: number;
  /** Excel rows of deleted IMPORTED rows; cleared in every generated workbook. */
  pendingClears: number[];
  /** Last row used by the imported file; rows added by the tool start after it. */
  lastImportedRow?: number;
  /** 2 = pictures of imported rows mapped by geometry (v1.3.2). */
  imageMapVersion?: number;
  importedAt?: number;
}

export interface AuditState {
  status: 'idle' | 'running' | 'done' | 'stopped' | 'error';
  chatName?: string;
  checked: number;
  images: number;
  alreadyRecorded: number;
  added: number;
  alerts: number;
  error?: string;
}

export interface InventoryState {
  configured: boolean;
  fileName: string;
  rows: number;
  needName: number;
  openAlerts: number;
  version: number;
  lastExportAt?: number;
  exportError?: string;
  exporting: boolean;
  /** There are changes in the table not yet written to the Excel file. */
  unsaved: boolean;
  catalogSize: number;
  imageSearch: 'off' | 'loading' | 'ready' | 'error';
  audit: AuditState;
}
