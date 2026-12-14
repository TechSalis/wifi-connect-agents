import type { RouterTypeInfo } from '@wificonnect/contracts';

interface SiteResponse {
  id: string;
  name: string;
  status: string;
}

interface RouterResponse {
  id: string;
  router_identity: string;
  display_name: string;
  router_type: string;
  status: string;
  last_seen_at: string | null;
}

interface RouterTypeResponse {
  display_name: string;
  router_type: 'mikrotik' | 'omada' | 'unifi' | 'tp-link' | 'generic';
  description: string;
  management_method: string;
  supports_ap: boolean;
  supports_vlans: boolean;
  supports_captive_portal: boolean;
  default_capabilities: string[];
  config_fields: {
    name: string;
    label: string;
    type: string;
    required: boolean;
    default?: unknown;
    options?: string[];
    description?: string;
    advanced?: boolean;
  }[];
}

interface TokenResponse {
  token: string;
  script_download_url: string;
}

interface ScriptResponse {
  script: string;
  script_source?: string;
}

interface HealthResponse {
  status: string;
  database: string;
  version: string;
}

interface UserResponse {
  id: string;
  email: string;
  name: string;
  status: string;
}

interface CreateUserResponse {
  id: string;
  email: string;
  status: string;
}

export class WifiConnectClient {
  private apiKey: string;
  private apiBase: string;

  constructor(apiKey: string, apiBase: string) {
    this.apiKey = apiKey;
    this.apiBase = apiBase;
  }

  private headers(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json',
    };
  }

  async validateKey(): Promise<boolean> {
    try {
      const res = await fetch(`${this.apiBase}/v1/owner/sites`, {
        headers: this.headers(),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async listSites(): Promise<SiteResponse[]> {
    const res = await fetch(`${this.apiBase}/v1/owner/sites`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Failed to list sites: ${res.status}`);
    return (await res.json()) as SiteResponse[];
  }

  async listRouters(siteId: string): Promise<RouterResponse[]> {
    const res = await fetch(`${this.apiBase}/v1/owner/routers?site_id=${siteId}`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Failed to list routers: ${res.status}`);
    return (await res.json()) as RouterResponse[];
  }

  async listRouterTypes(): Promise<RouterTypeResponse[]> {
    const res = await fetch(`${this.apiBase}/v1/owner/router-types`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Failed to list router types: ${res.status}`);
    return (await res.json()) as RouterTypeResponse[];
  }

  async createRegistrationToken(siteId: string, routerType: string, displayName?: string): Promise<TokenResponse> {
    const res = await fetch(`${this.apiBase}/v1/owner/routers/bootstrap-script`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ site_id: siteId, router_type: routerType, display_name: displayName }),
    });
    if (!res.ok) throw new Error(`Failed to create registration token: ${res.status}`);
    return (await res.json()) as TokenResponse;
  }

  async generateBootstrapScript(siteId: string, routerType: string, registrationToken: string, vendorConfig?: Record<string, unknown>): Promise<string> {
    const res = await fetch(`${this.apiBase}/v1/owner/routers/bootstrap-script`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ 
        site_id: siteId, 
        router_type: routerType, 
        registration_token: registrationToken,
        vendor_config: vendorConfig 
      }),
    });
    if (!res.ok) throw new Error(`Failed to generate bootstrap script: ${res.status}`);
    const data = (await res.json()) as ScriptResponse;
    return data.script ?? data.script_source ?? '';
  }

  async generateFirstBootScript(siteId: string, routerType: string, registrationToken: string, vendorConfig?: Record<string, unknown>): Promise<string> {
    const res = await fetch(`${this.apiBase}/v1/owner/routers/bootstrap-script`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ 
        site_id: siteId, 
        router_type: routerType, 
        registration_token: registrationToken,
        vendor_config: vendorConfig,
        first_boot: true 
      }),
    });
    if (!res.ok) throw new Error(`Failed to generate first-boot script: ${res.status}`);
    const data = (await res.json()) as ScriptResponse;
    return data.script ?? data.script_source ?? '';
  }

  async getHealth(): Promise<HealthResponse> {
    const res = await fetch(`${this.apiBase}/v1/health`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Health check failed: ${res.status}`);
    return (await res.json()) as HealthResponse;
  }

  async listUsers(siteId: string): Promise<UserResponse[]> {
    const res = await fetch(`${this.apiBase}/v1/owner/sites/${siteId}/users`, {
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Failed to list users: ${res.status}`);
    return (await res.json()) as UserResponse[];
  }

  async createUser(siteId: string, email: string, password: string, planId?: string): Promise<CreateUserResponse> {
    const res = await fetch(`${this.apiBase}/v1/owner/sites/${siteId}/users`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ email, password, plan_id: planId }),
    });
    if (!res.ok) throw new Error(`Failed to create user: ${res.status}`);
    return (await res.json()) as CreateUserResponse;
  }
}