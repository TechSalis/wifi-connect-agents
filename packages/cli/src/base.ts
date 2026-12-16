// Vendor types mirror the API's VendorTypeSchema enum. The API remains the
// source of truth and validates this value on every call; the CLI keeps a
// local copy so it can build and run standalone (no monorepo checkout, no
// file: dependency on the main repo's contracts package).
export type VendorType = 'mikrotik' | 'omada' | 'unifi' | 'tp-link' | 'generic';

export const VENDOR_TYPES: VendorType[] = ['mikrotik', 'omada', 'unifi', 'tp-link', 'generic'];

export function isVendorType(value: string): value is VendorType {
  return (VENDOR_TYPES as string[]).includes(value);
}

export interface InstallContext {
  vendorType: VendorType;
  siteId: string;
  routerIp?: string;
  sshUsername?: string;
  sshPassword?: string;
  routerConfig?: Record<string, unknown>;
  // WiFi Connect session token (value of the wifi_connect_session cookie),
  // obtained via email/password login. The API authenticates owner routes
  // by session cookie only — there are no API keys.
  sessionToken: string;
  apiBase: string;
  autoBackup: boolean;
  interactive: boolean;
}

export interface InstallResult {
  success: boolean;
  routerIdentifier?: string;
  credentialSecret?: string;
  backupFile?: string;
  firstBootScriptGenerated?: boolean;
  errors: string[];
  warnings: string[];
}

export abstract class BaseRouterInstaller {
  public vendorType: VendorType;

  constructor(vendorType: VendorType) {
    this.vendorType = vendorType;
  }

  abstract install(ctx: InstallContext): Promise<InstallResult>;

  async preflight(ctx: InstallContext): Promise<{ ok: boolean; message: string }> {
    return { ok: true, message: 'Preflight checks passed' };
  }

  async postflight(ctx: InstallContext, result: InstallResult): Promise<InstallResult> {
    return result;
  }
}
