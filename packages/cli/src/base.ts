import type { VendorType } from '@wificonnect/contracts';

export interface InstallContext {
  vendorType: VendorType;
  routerType: VendorType;
  siteId: string;
  routerIp?: string;
  sshUsername?: string;
  sshPassword?: string;
  routerConfig?: Record<string, unknown>;
  apiKey: string;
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
