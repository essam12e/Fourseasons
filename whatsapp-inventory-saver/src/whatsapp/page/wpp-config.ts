/**
 * Runs in the page's MAIN world BEFORE WA-JS. Hardens WA-JS for privacy:
 * no Google Analytics, no device-name change, no link-preview servers, no
 * status sync. Nothing leaves the device because of this extension.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any;
w.WPPConfig = {
  ...(w.WPPConfig ?? {}),
  disableGoogleAnalytics: true,
  googleAnalyticsId: null,
  googleAnalyticsUserProperty: {},
  poweredBy: null,
  deviceName: false,
  linkPreviewApiServers: null,
  sendStatusToDevice: false,
  syncAllStatus: false,
  liveLocationLimit: 0,
};
