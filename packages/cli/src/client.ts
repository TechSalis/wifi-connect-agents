import type { VendorType } from './base';

export const SESSION_COOKIE_NAME = 'wifi_connect_session';

export interface SiteResponse {
  id: string;
  name: string;
  status?: string;
}

export interface RouterResponse {
  id: string;
  router_identifier: string;
  nickname: string;
  vendor_type?: string;
  status: string;
  last_seen_at: string | null;
}

export interface TokenResponse {
  ok: boolean;
  registration_token: string;
  router_identifier_prefix?: string;
  expires_at?: string;
  message?: string;
}

export interface HealthResponse {
  status: string;
  service?: string;
  version?: string;
  environment?: string;
  checks?: { database?: string; storage?: string };
  timestamp?: string;
}

export interface LoginUser {
  id: string;
  email_normalized: string;
  name: string | null;
  role: string;
  site_id: string | null;
}

export interface LoginResult {
  sessionToken: string;
  user: LoginUser;
}

interface LoginResponseBody {
  user: LoginUser;
  session: { id: string; expiresAt: string };
}

/**
 * WiFi Connect API client. The API authenticates owner routes with the
 * wifi_connect_session cookie only (no API keys, no Bearer tokens), so every
 * request carries `Cookie: wifi_connect_session=<token>`. No Origin header
 * is sent, which keeps the API's cross-origin CSRF guard out of the way.
 */
export class WifiConnectClient {
  constructor(
    private sessionToken: string | undefined,
    private apiBase: string
  ) {}

  private url(path: string): string {
    return `${this.apiBase.replace(/\/+$/, '')}${path}`;
  }

  private headers(jsonBody = false): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.sessionToken) {
      headers.Cookie = `${SESSION_COOKIE_NAME}=${this.sessionToken}`;
    }
    if (jsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  private async jsonRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(this.url(path), {
      ...init,
      headers: { ...this.headers(init.body !== undefined), ...(init.headers as Record<string, string> | undefined) },
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`API ${res.status} on ${path}: ${text.slice(0, 300)}`);
    }
    return JSON.parse(text) as T;
  }

  private async textRequest(path: string, body: unknown): Promise<string> {
    const res = await fetch(this.url(path), {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`API ${res.status} on ${path}: ${text.slice(0, 300)}`);
    }
    return text;
  }

  /**
   * Log in with the owner's WiFi Connect email/password (same credentials as
   * the web app) and return the session token. The token lives in memory
   * only; the CLI never writes it to disk.
   */
  static async login(email: string, password: string, apiBase: string): Promise<LoginResult> {
    const res = await fetch(`${apiBase.replace(/\/+$/, '')}/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Login failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
    }
    const body = JSON.parse(text) as LoginResponseBody;
    let sessionToken = body.session?.id ?? '';
    if (!sessionToken) {
      const setCookie = res.headers.get('set-cookie') ?? '';
      const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
      sessionToken = match?.[1] ?? '';
    }
    if (!sessionToken) {
      throw new Error('Login succeeded but the API returned no session token');
    }
    return { sessionToken, user: body.user };
  }

  async validateSession(): Promise<boolean> {
    if (!this.sessionToken) return false;
    try {
      const res = await fetch(this.url('/v1/auth/me'), { headers: this.headers() });
      return res.ok;
    } catch {
      return false;
    }
  }

  async listSites(): Promise<SiteResponse[]> {
    const data = await this.jsonRequest<{ sites: SiteResponse[] }>('/v1/owner/sites');
    return data.sites ?? [];
  }

  async listRouters(siteId: string): Promise<RouterResponse[]> {
    const data = await this.jsonRequest<{ routers: RouterResponse[]; count: number }>(
      `/v1/owner/routers?site_id=${encodeURIComponent(siteId)}`
    );
    return data.routers ?? [];
  }

  async createRegistrationToken(
    siteId: string,
    vendorType: VendorType,
    nickname: string
  ): Promise<TokenResponse> {
    return this.jsonRequest<TokenResponse>('/v1/owner/registration-tokens', {
      method: 'POST',
      body: JSON.stringify({ site_id: siteId, vendor_type: vendorType, nickname }),
    });
  }

  /**
   * Generate the authoritative bootstrap script. The API returns it as
   * text/plain (not JSON), which is why this uses textRequest.
   */
  async generateBootstrapScript(
    siteId: string,
    vendorType: VendorType,
    registrationToken: string,
    vendorConfig?: Record<string, unknown>,
    nickname?: string,
    routerIdentifier?: string
  ): Promise<string> {
    return this.textRequest('/v1/owner/routers/bootstrap-script', {
      registration_token: registrationToken,
      vendor_type: vendorType,
      site_id: siteId,
      vendor_config: vendorConfig ?? {},
      nickname,
      router_identifier: routerIdentifier,
    });
  }

  /** First-boot variant: baseline LAN setup for brand-new routers (no IP yet). */
  async generateFirstBootScript(
    siteId: string,
    vendorType: VendorType,
    registrationToken: string,
    vendorConfig?: Record<string, unknown>,
    nickname?: string,
    routerIdentifier?: string
  ): Promise<string> {
    return this.textRequest('/v1/owner/routers/bootstrap-script', {
      registration_token: registrationToken,
      vendor_type: vendorType,
      site_id: siteId,
      vendor_config: vendorConfig ?? {},
      nickname,
      router_identifier: routerIdentifier,
      first_boot: true,
    });
  }

  async getHealth(): Promise<HealthResponse> {
    return this.jsonRequest<HealthResponse>('/v1/health');
  }
}
