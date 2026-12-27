/** Minimal W3C WebHID type declarations so TypeScript builds cleanly everywhere. */

export interface WebHidReportItem {
  reportSize?: number;
  reportCount?: number;
}

export interface WebHidReportInfo {
  reportId: number;
  items?: WebHidReportItem[];
}

export interface WebHidCollectionInfo {
  usagePage: number;
  usage: number;
  inputReports?: WebHidReportInfo[];
  outputReports?: WebHidReportInfo[];
  featureReports?: WebHidReportInfo[];
}

export interface WebHidInputReportEvent extends Event {
  readonly device: WebHidDevice;
  readonly reportId: number;
  readonly data: DataView;
}

export interface WebHidConnectionEvent extends Event {
  readonly device: WebHidDevice;
}

export interface WebHidDevice extends EventTarget {
  readonly opened: boolean;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string;
  readonly collections: WebHidCollectionInfo[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: BufferSource | Uint8Array<ArrayBufferLike>): Promise<void>;
  sendFeatureReport(reportId: number, data: BufferSource | Uint8Array<ArrayBufferLike>): Promise<void>;
  receiveFeatureReport(reportId: number): Promise<DataView>;
}

export interface WebHidFilter {
  vendorId?: number;
  productId?: number;
  usagePage?: number;
  usage?: number;
}

export interface WebHidManager extends EventTarget {
  getDevices(): Promise<WebHidDevice[]>;
  requestDevice(options: { filters: WebHidFilter[] }): Promise<WebHidDevice[]>;
}

export function getNavigatorHid(): WebHidManager | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & { hid?: WebHidManager };
  return nav.hid ?? null;
}

export function isWebHidSupported(): boolean {
  return getNavigatorHid() !== null;
}
