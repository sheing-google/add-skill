import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import type { ParsedSource, AgentType, SkillMetadata } from './types.js';
import { agents } from './agents.js';
import { uninstallSkillFromAgent } from './installer.js';

export interface InstalledSkillInfo {
  name: string;
  description: string;
  source: string;
  parsedSource: ParsedSource;
  installations: {
    agent: AgentType;
    global: boolean;
    installedAt: string;
    path: string;
  }[];
}

/**
 * Lists all skills installed across all agents
 */
export async function listInstalledSkills(cwd: string = process.cwd()): Promise<InstalledSkillInfo[]> {
  const skillsMap = new Map<string, InstalledSkillInfo>();

  for (const [agentType, config] of Object.entries(agents)) {
    const type = agentType as AgentType;

    // Check local and global directories
    const dirs = [
      { path: join(cwd, config.skillsDir), global: false },
      { path: config.globalSkillsDir, global: true }
    ];

    for (const { path, global } of dirs) {
      try {
        const entries = await readdir(path, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            const skillDir = join(path, entry.name);
            try {
              const metadataContent = await readFile(join(skillDir, '.skill-metadata.json'), 'utf-8');
              const metadata: SkillMetadata = JSON.parse(metadataContent);

              let info = skillsMap.get(metadata.name);
              if (!info) {
                info = {
                  name: metadata.name,
                  description: metadata.description,
                  source: metadata.source.url + (metadata.source.subpath ? ` (${metadata.source.subpath})` : ''),
                  parsedSource: metadata.source,
                  installations: []
                };
                skillsMap.set(metadata.name, info);
              }

              info.installations.push({
                agent: type,
                global,
                installedAt: metadata.installedAt,
                path: skillDir
              });
            } catch {
              // No metadata, skip or handle as legacy?
              // The requirement says "Without list/update/remove ... we can't uniformly view status"
              // So only showing those with metadata is probably fine for now.
            }
          }
        }
      } catch {
        // Directory doesn't exist, skip
      }
    }
  }

  return Array.from(skillsMap.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Removes a skill from specified agents
 */
export async function removeSkill(
  skillName: string,
  installations: { agent: AgentType; global: boolean }[],
  cwd: string = process.cwd()
) {
  const results = [];
  for (const inst of installations) {
    const result = await uninstallSkillFromAgent(skillName, inst.agent, { global: inst.global, cwd });
    results.push({
      ...inst,
      ...result
    });
  }
  return results;
}
