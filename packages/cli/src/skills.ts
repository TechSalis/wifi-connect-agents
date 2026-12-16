import type { VendorType, InstallContext, InstallResult } from './base';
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
  vendor_type: string;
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
  // Bundled copies live in packages/cli/metadata/<vendor>.yaml (created by
  // the prebuild copy step from the canonical skill packages) so the
  // installed CLI works standalone. The canonical repo path is tried too
  // for running from a source checkout without a build.
  const candidates = [
    path.join(__dirname, '..', 'metadata', `${vendorType}.yaml`),
    path.resolve(__dirname, '..', '..', '..', 'packages', vendorType, vendorType, 'metadata.yaml'),
  ];
  for (const metadataPath of candidates) {
    try {
      if (fs.existsSync(metadataPath)) {
        const yaml = require('js-yaml');
        const content = fs.readFileSync(metadataPath, 'utf-8');
        return yaml.load(content) as SkillMetadata;
      }
    } catch (e) {
      console.warn(`Failed to load metadata for ${vendorType}:`, e instanceof Error ? e.message : String(e));
    }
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
