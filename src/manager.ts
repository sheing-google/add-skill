import { readdir, readFile, rm } from 'fs/promises';
import { join } from 'path';
import { agents } from './agents.js';
import type { AgentType, SkillMetadata } from './types.js';

export interface InstalledSkill extends SkillMetadata {
  agents: AgentType[];
  paths: Record<AgentType, string>;
  isGlobal: boolean;
}

export async function listInstalledSkills(options: { global?: boolean; cwd?: string } = {}): Promise<InstalledSkill[]> {
  const installedSkills: Map<string, InstalledSkill> = new Map();

  const isGlobal = !!options.global;

  for (const [agentType, agentConfig] of Object.entries(agents)) {
    const targetBase = isGlobal
      ? agentConfig.globalSkillsDir
      : join(options.cwd || process.cwd(), agentConfig.skillsDir);

    try {
      const entries = await readdir(targetBase, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const skillDir = join(targetBase, entry.name);
          try {
            const metadataPath = join(skillDir, '.skill-metadata.json');
            const metadataContent = await readFile(metadataPath, 'utf-8');
            const metadata = JSON.parse(metadataContent) as SkillMetadata;

            const existing = installedSkills.get(metadata.name);
            if (existing) {
              existing.agents.push(agentType as AgentType);
              existing.paths[agentType as AgentType] = skillDir;
            } else {
              installedSkills.set(metadata.name, {
                ...metadata,
                agents: [agentType as AgentType],
                paths: { [agentType as AgentType]: skillDir },
                isGlobal,
              });
            }
          } catch {
            // No metadata, check for SKILL.md as fallback
            try {
              const skillMdPath = join(skillDir, 'SKILL.md');
              await readFile(skillMdPath, 'utf-8');
              // Found SKILL.md but no metadata.
              const name = entry.name;
              const existing = installedSkills.get(name);
              if (existing) {
                existing.agents.push(agentType as AgentType);
                existing.paths[agentType as AgentType] = skillDir;
              } else {
                installedSkills.set(name, {
                  name,
                  source: 'unknown',
                  installedAt: 'unknown',
                  agents: [agentType as AgentType],
                  paths: { [agentType as AgentType]: skillDir },
                  isGlobal,
                });
              }
            } catch {
              // Not a skill directory
            }
          }
        }
      }
    } catch {
      // Directory doesn't exist
    }
  }

  return Array.from(installedSkills.values());
}

export async function removeSkill(skillName: string, options: { global?: boolean; cwd?: string; agent?: AgentType[] } = {}): Promise<{ agent: AgentType; success: boolean; error?: string }[]> {
  const results: { agent: AgentType; success: boolean; error?: string }[] = [];

  // We need to find where it is installed.
  const installed = await listInstalledSkills(options);
  const skill = installed.find(s => s.name.toLowerCase() === skillName.toLowerCase());

  if (!skill) {
    throw new Error(`Skill "${skillName}" not found.`);
  }

  const targetAgents = options.agent || skill.agents;

  for (const agentType of targetAgents) {
    const path = skill.paths[agentType];
    if (path) {
      try {
        await rm(path, { recursive: true, force: true });
        results.push({ agent: agentType, success: true });
      } catch (error) {
        results.push({ agent: agentType, success: false, error: error instanceof Error ? error.message : 'Unknown error' });
      }
    }
  }

  return results;
}
