import type { VendorType, VendorDefinition } from '@wificonnect/contracts';
import { getVendorDefinition, listVendorTypes } from '@wificonnect/contracts';
import type { InstallContext, InstallResult } from './base';
import * as fs from 'fs';
import * as path from 'path';

export interface ConfigField {
  name: string;
  label: string;
  type: 'text' | 'password' | 'number' | 'boolean' | 'select' | 'multiselect';
  required: boolean;
  default?: unknown;
  options?: string[];
  description?: string;
  advanced?: boolean;
}

export interface SkillMetadata {
  name: string;
  vendor: string;
  version: string;
  router_type: string;
  description: string;
  management_method: string;
  supports_ap: boolean;
  supports_vlans: boolean;
  supports_captive_portal: boolean;
  default_capabilities?: string[];
  credentials_required: string[];
  config_fields: ConfigField[];
  commands: Record<string, string>;
  command_stages?: Record<string, 'onboarding' | 'configuration' | 'operations' | 'recovery'>;
}

export interface RouterTypeInfo {
  vendorType: VendorType;
  displayName: string;
  managementMethod: 'ssh' | 'api' | 'http' | 'local';
  supportsAp: boolean;
  supportsVlans: boolean;
  supportsCaptivePortal: boolean;
  discoveryDescription: string;
}

export interface SkillInstaller {
  vendorType: VendorType;
  displayName: string;
  install(ctx: InstallContext): Promise<InstallResult>;
}

export class SkillRegistry {
  private skills = new Map<VendorType, SkillInstaller>();
  public metadata = new Map<VendorType, SkillMetadata>();

  register(skill: SkillInstaller): void {
    this.skills.set(skill.vendorType, skill);
  }

  get(vendorType: VendorType): SkillInstaller | undefined {
    return this.skills.get(vendorType);
  }

  getInstaller(vendorType: VendorType): SkillInstaller | undefined {
    return this.skills.get(vendorType);
  }

  getMetadata(vendorType: VendorType): SkillMetadata | undefined {
    return this.metadata.get(vendorType);
  }

  getAll(): SkillInstaller[] {
    return Array.from(this.skills.values());
  }

  has(vendorType: VendorType): boolean {
    return this.skills.has(vendorType);
  }
}

export const skillRegistry = new SkillRegistry();

// Import all vendor installer classes
import { MikroTikInstaller } from './installers/mikrotik';
import { GenericInstaller } from './installers/generic';
import { OmadaInstaller } from './installers/omada';
import { UnifiInstaller } from './installers/unifi';
import { TpLinkInstaller } from './installers/tp-link';

// Register all installers
skillRegistry.register(new MikroTikInstaller());
skillRegistry.register(new GenericInstaller());
skillRegistry.register(new OmadaInstaller());
skillRegistry.register(new UnifiInstaller());
skillRegistry.register(new TpLinkInstaller());

function loadMetadata(vendorType: VendorType): SkillMetadata | null {
  try {
    // Try to load from the agents/packages/<vendor>/<vendor>/metadata.yaml path
    const metadataPath = path.resolve(__dirname, '..', '..', '..', '..', 'agents', 'packages', vendorType, vendorType, 'metadata.yaml');
    if (fs.existsSync(metadataPath)) {
      const yaml = require('js-yaml');
      const content = fs.readFileSync(metadataPath, 'utf-8');
      return yaml.load(content) as SkillMetadata;
    }
  } catch (e) {
    console.warn(`Failed to load metadata for ${vendorType}:`, e instanceof Error ? e.message : String(e));
  }
  return null;
}

// Load metadata for all registered skills
for (const skill of skillRegistry.getAll()) {
  const meta = loadMetadata(skill.vendorType);
  if (meta) {
    skillRegistry.metadata.set(skill.vendorType, meta);
  }
}

export async function loadAllSkills(): Promise<void> {
  console.log(`📦 Loaded ${skillRegistry.getAll().length} router skills`);
}
