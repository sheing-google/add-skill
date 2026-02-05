import { mkdir, cp, access, readdir, writeFile, readFile, rm } from 'fs/promises';
import { join, basename, normalize, resolve, sep } from 'path';
import type { Skill, AgentType, SkillMetadata, InstalledSkill, ParsedSource } from './types.js';
import { agents } from './agents.js';

export interface InstallResult {
  success: boolean;
  path: string;
  error?: string;
}

/**
 * Sanitizes a filename/directory name to prevent path traversal attacks
 * @param name - The name to sanitize
 * @returns Sanitized name safe for use in file paths
 */
function sanitizeName(name: string): string {
  // Remove any path separators and null bytes
  let sanitized = name.replace(/[\/\\:\0]/g, '');
  
  // Remove leading/trailing dots and spaces
  sanitized = sanitized.replace(/^[.\s]+|[.\s]+$/g, '');
  
  // Replace any remaining dots at the start (to prevent ..)
  sanitized = sanitized.replace(/^\.+/, '');
  
  // If the name becomes empty after sanitization, use a default
  if (!sanitized || sanitized.length === 0) {
    sanitized = 'unnamed-skill';
  }
  
  // Limit length to prevent issues
  if (sanitized.length > 255) {
    sanitized = sanitized.substring(0, 255);
  }
  
  return sanitized;
}

/**
 * Validates that a path is within an expected base directory
 * @param basePath - The expected base directory
 * @param targetPath - The path to validate
 * @returns true if targetPath is within basePath
 */
function isPathSafe(basePath: string, targetPath: string): boolean {
  const normalizedBase = normalize(resolve(basePath));
  const normalizedTarget = normalize(resolve(targetPath));
  
  return normalizedTarget.startsWith(normalizedBase + sep) || 
         normalizedTarget === normalizedBase;
}

export async function installSkillForAgent(
  skill: Skill,
  agentType: AgentType,
  options: { global?: boolean; cwd?: string; source?: ParsedSource } = {}
): Promise<InstallResult> {
  const agent = agents[agentType];
  
  // Sanitize skill name to prevent directory traversal
  const rawSkillName = skill.name || basename(skill.path);
  const skillName = sanitizeName(rawSkillName);
  
  const targetBase = options.global
    ? agent.globalSkillsDir
    : join(options.cwd || process.cwd(), agent.skillsDir);

  const targetDir = join(targetBase, skillName);
  
  // Validate that the target directory is within the expected base
  if (!isPathSafe(targetBase, targetDir)) {
    return {
      success: false,
      path: targetDir,
      error: 'Invalid skill name: potential path traversal detected',
    };
  }

  try {
    await mkdir(targetDir, { recursive: true });
    await copyDirectory(skill.path, targetDir);

    // Save metadata
    if (options.source) {
      const metadata: SkillMetadata = {
        name: skill.name,
        source: options.source,
        installedAt: new Date().toISOString(),
      };
      await writeFile(
        join(targetDir, '.skill-metadata.json'),
        JSON.stringify(metadata, null, 2)
      );
    }

    return { success: true, path: targetDir };
  } catch (error) {
    return {
      success: false,
      path: targetDir,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

const EXCLUDE_FILES = new Set([
  'README.md',
  'metadata.json',
]);

const isExcluded = (name: string): boolean => {
  if (EXCLUDE_FILES.has(name)) return true;
  if (name.startsWith('_')) return true; // Templates, section definitions
  return false;
};

async function copyDirectory(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });

  const entries = await readdir(src, { withFileTypes: true });

  for (const entry of entries) {
    if (isExcluded(entry.name)) {
      continue;
    }

    const srcPath = join(src, entry.name);
    const destPath = join(dest, entry.name);

    if (entry.isDirectory()) {
      await copyDirectory(srcPath, destPath);
    } else {
      await cp(srcPath, destPath);
    }
  }
}

export async function isSkillInstalled(
  skillName: string,
  agentType: AgentType,
  options: { global?: boolean; cwd?: string } = {}
): Promise<boolean> {
  const agent = agents[agentType];
  
  // Sanitize skill name
  const sanitized = sanitizeName(skillName);
  
  const targetBase = options.global
    ? agent.globalSkillsDir
    : join(options.cwd || process.cwd(), agent.skillsDir);
  
  const skillDir = join(targetBase, sanitized);
  
  // Validate path safety
  if (!isPathSafe(targetBase, skillDir)) {
    return false;
  }

  try {
    await access(skillDir);
    return true;
  } catch {
    return false;
  }
}

export function getInstallPath(
  skillName: string,
  agentType: AgentType,
  options: { global?: boolean; cwd?: string } = {}
): string {
  const agent = agents[agentType];
  
  // Sanitize skill name
  const sanitized = sanitizeName(skillName);
  
  const targetBase = options.global
    ? agent.globalSkillsDir
    : join(options.cwd || process.cwd(), agent.skillsDir);
  
  const installPath = join(targetBase, sanitized);
  
  // Validate path safety
  if (!isPathSafe(targetBase, installPath)) {
    throw new Error('Invalid skill name: potential path traversal detected');
  }
  
  return installPath;
}

export async function uninstallSkill(
  skillName: string,
  agentType: AgentType,
  options: { global?: boolean; cwd?: string } = {}
): Promise<InstallResult> {
  const targetPath = getInstallPath(skillName, agentType, options);

  try {
    await rm(targetPath, { recursive: true, force: true });
    return { success: true, path: targetPath };
  } catch (error) {
    return {
      success: false,
      path: targetPath,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

export async function getInstalledSkills(cwd: string = process.cwd()): Promise<InstalledSkill[]> {
  const skillsMap = new Map<string, InstalledSkill>();
  const agentTypes = Object.keys(agents) as AgentType[];

  for (const agentType of agentTypes) {
    const agent = agents[agentType];

    // Check both local and global
    const locations = [
      { path: join(cwd, agent.skillsDir), global: false },
      { path: agent.globalSkillsDir, global: true },
    ];

    for (const location of locations) {
      try {
        const entries = await readdir(location.path, { withFileTypes: true });

        for (const entry of entries) {
          if (entry.isDirectory()) {
            const skillPath = join(location.path, entry.name);
            const metadataPath = join(skillPath, '.skill-metadata.json');

            let metadata: SkillMetadata | undefined;
            try {
              const metadataContent = await readFile(metadataPath, 'utf-8');
              metadata = JSON.parse(metadataContent);
            } catch {
              // No metadata, but still a skill directory
            }

            const skillName = metadata?.name || entry.name;
            let installedSkill = skillsMap.get(skillName);

            if (!installedSkill) {
              installedSkill = {
                name: skillName,
                metadata,
                agents: [],
              };
              skillsMap.set(skillName, installedSkill);
            }

            // Only add if not already present for this agent/global combo
            if (!installedSkill.agents.find(a => a.type === agentType && a.global === location.global)) {
              installedSkill.agents.push({
                type: agentType,
                global: location.global,
                path: skillPath,
              });
            }

            // Prefer metadata from any instance if available
            if (!installedSkill.metadata && metadata) {
              installedSkill.metadata = metadata;
            }
          }
        }
      } catch {
        // Directory doesn't exist, skip
      }
    }
  }

  return Array.from(skillsMap.values());
}
