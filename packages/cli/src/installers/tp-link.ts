import { BaseRouterInstaller, InstallContext, InstallResult } from '../base';
import { VendorType } from '@wificonnect/contracts';

export class TpLinkInstaller extends BaseRouterInstaller {
  displayName = 'TP-Link';
  constructor() {
    super('tp-link');
  }

  async install(ctx: InstallContext): Promise<InstallResult> {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
      console.log('📡 TP-Link Standalone Router Setup');
      console.log(`   Site ID: ${ctx.siteId}`);
      console.log('');

      // Get the registration token from the API
      console.log('🔐 Creating registration token...');
      const client = new (require('../client').WifiConnectClient)(ctx.apiKey, ctx.apiBase);
      const { token: registrationToken, script_download_url } = await client.createRegistrationToken(ctx.siteId, ctx.vendorType, `TP-Link Router`);

      // Generate the authoritative bootstrap script from the API
      console.log('📜 Generating bootstrap script from API...');
      const routerConfig = {
        controller_url: ctx.routerConfig?.controller_url,
        controller_username: ctx.routerConfig?.controller_username,
        controller_password: ctx.routerConfig?.controller_password,
      };
      const script = await client.generateBootstrapScript(ctx.siteId, ctx.vendorType, registrationToken, routerConfig);

      console.log('');
      console.log('📋 TP-Link setup via bootstrap script:');
      console.log('');
      console.log('  The API generates a Node.js script that uses the TP-Link API to:');
      console.log('    1. Authenticate and discover SSIDs');
      console.log('    2. Configure guest network / captive portal');
      console.log('    3. Register the router with WiFi Connect');
      console.log('    4. Download and install the agent');
      console.log('');
      console.log('  To run the bootstrap script:');
      console.log('    1. Ensure Node.js is installed');
      console.log('    2. Save the script below as tp-link-bootstrap.js');
      console.log('    3. Run: node tp-link-bootstrap.js');
      console.log('');
      console.log('  Or use the script download URL:');
      console.log(`    ${script_download_url}`);
      console.log('');
      console.log('--- SCRIPT START ---');
      console.log(script);
      console.log('--- SCRIPT END ---');
      console.log('');
      console.log('✅ TP-Link bootstrap script generated');
      return { success: true, errors, warnings };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      return { success: false, errors, warnings };
    }
  }
}