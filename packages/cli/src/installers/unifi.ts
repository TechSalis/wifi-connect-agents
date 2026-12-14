import { BaseRouterInstaller, InstallContext, InstallResult } from '../base';
import { VendorType } from '@wificonnect/contracts';

export class UnifiInstaller extends BaseRouterInstaller {
  displayName = 'UniFi Controller';
  constructor() {
    super('unifi');
  }

  async install(ctx: InstallContext): Promise<InstallResult> {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
      console.log('📡 Ubiquiti UniFi Controller Setup');
      console.log(`   Site ID: ${ctx.siteId}`);
      console.log('');

      // Get the registration token from the API
      console.log('🔐 Creating registration token...');
      const client = new (require('../client').WifiConnectClient)(ctx.apiKey, ctx.apiBase);
      const { token: registrationToken, script_download_url } = await client.createRegistrationToken(ctx.siteId, ctx.vendorType, `UniFi Controller`);

      // Generate the authoritative bootstrap script from the API
      console.log('📜 Generating bootstrap script from API...');
      const routerConfig = {
        controller_url: ctx.routerConfig?.controller_url,
        controller_username: ctx.routerConfig?.controller_username,
        controller_password: ctx.routerConfig?.controller_password,
        site_name: ctx.routerConfig?.site_name,
      };
      const script = await client.generateBootstrapScript(ctx.siteId, ctx.vendorType, registrationToken, routerConfig);

      console.log('');
      console.log('📋 UniFi setup via bootstrap script:');
      console.log('');
      console.log('  The API generates a Node.js script that uses the UniFi Controller API to:');
      console.log('    1. Discover existing WLANs on the controller');
      console.log('    2. Configure guest network / captive portal settings');
      console.log('    3. Register the router with WiFi Connect');
      console.log('    4. Download and install the agent');
      console.log('');
      console.log('  To run the bootstrap script:');
      console.log('    1. Ensure Node.js is installed on the machine running UniFi Controller');
      console.log('    2. Save the script below as unifi-bootstrap.js');
      console.log('    3. Run: node unifi-bootstrap.js');
      console.log('');
      console.log('  Or use the script download URL (requires controller to fetch from API):');
      console.log(`    ${script_download_url}`);
      console.log('');
      console.log('--- SCRIPT START ---');
      console.log(script);
      console.log('--- SCRIPT END ---');
      console.log('');
      console.log('✅ UniFi bootstrap script generated');
      return { success: true, errors, warnings };
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      return { success: false, errors, warnings };
    }
  }
}