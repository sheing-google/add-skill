#!/usr/bin/env tsx

import assert from 'node:assert';
import { mkdir, rm, access, readFile, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { installSkillForAgent, uninstallSkillFromAgent } from '../src/installer.js';
import { listInstalledSkills, removeSkill } from '../src/lifecycle.js';
import { agents } from '../src/agents.js';
import type { Skill, ParsedSource } from '../src/types.js';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => Promise<void>) {
  return (async () => {
    try {
      await fn();
      console.log(`✓ ${name}`);
      passed++;
    } catch (err) {
      console.log(`✗ ${name}`);
      console.error(`  ${(err as Error).message}`);
      failed++;
    }
  })();
}

const TEST_CWD = resolve('./test-temp');

async function setup() {
  await rm(TEST_CWD, { recursive: true, force: true });
  await mkdir(TEST_CWD, { recursive: true });
}

async function teardown() {
  await rm(TEST_CWD, { recursive: true, force: true });
}

(async () => {
  await setup();

  await test('Installation saves metadata', async () => {
    const skillDir = join(TEST_CWD, 'my-skill-src');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '---\nname: my-skill\ndescription: test skill\n---');
    await writeFile(join(skillDir, 'main.ts'), 'console.log("hello")');

    const skill: Skill = {
      name: 'my-skill',
      description: 'test skill',
      path: skillDir
    };

    const source: ParsedSource = {
      type: 'github',
      url: 'https://github.com/owner/repo.git',
      ref: 'main'
    };

    // Install for 'cursor' agent in TEST_CWD
    const result = await installSkillForAgent(skill, 'cursor', { cwd: TEST_CWD, source });
    assert.strictEqual(result.success, true);

    const installedPath = join(TEST_CWD, agents['cursor'].skillsDir, 'my-skill');
    await access(join(installedPath, '.skill-metadata.json'));

    const metadata = JSON.parse(await readFile(join(installedPath, '.skill-metadata.json'), 'utf-8'));
    assert.strictEqual(metadata.name, 'my-skill');
    assert.strictEqual(metadata.source.url, source.url);
  });

  await test('listInstalledSkills finds installed skills', async () => {
    const installed = await listInstalledSkills(TEST_CWD);
    const mySkill = installed.find(s => s.name === 'my-skill');
    assert.ok(mySkill);
    assert.strictEqual(mySkill.installations.length, 1);
    assert.strictEqual(mySkill.installations[0].agent, 'cursor');
  });

  await test('removeSkill removes the skill', async () => {
    const installed = await listInstalledSkills(TEST_CWD);
    const mySkill = installed.find(s => s.name === 'my-skill');

    await removeSkill('my-skill', mySkill!.installations, TEST_CWD);

    const installedPath = join(TEST_CWD, agents['cursor'].skillsDir, 'my-skill');
    try {
      await access(installedPath);
      assert.fail('Directory should have been removed');
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
      // Success, directory is gone
    }

    const installedAfter = await listInstalledSkills(TEST_CWD);
    assert.strictEqual(installedAfter.find(s => s.name === 'my-skill'), undefined);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  await teardown();
  process.exit(failed > 0 ? 1 : 0);
})();
