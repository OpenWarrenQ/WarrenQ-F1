---
name: find-skills
description: Helps users discover and install agent skills when they ask questions like "how do I do X", "find a skill for X", "is there a skill that can...", or express interest in extending capabilities. This skill should be used when the user is looking for functionality that might exist as an installable skill.
---

# Find Skills

This skill helps you discover and install skills from the open agent skills ecosystem.

## When to Use This Skill

Use this skill when the user:

- Asks "how do I do X" where X might be a common task with an existing skill
- Says "find a skill for X" or "is there a skill for X"
- Asks "can you do X" where X is a specialized capability
- Expresses interest in extending agent capabilities
- Wants to search for tools, templates, or workflows
- Mentions they wish they had help with a specific domain (design, testing, deployment, etc.)

## What is the Skills CLI?

The Skills CLI (`npx skills`) is the package manager for the open agent skills ecosystem. Skills are modular packages that extend agent capabilities with specialized knowledge, workflows, and tools.

**Key commands:**

- `npx skills find [query]` - Search for skills interactively or by keyword
- `npx skills add <package>` - Install a skill from GitHub or other sources
- `npx skills check` - Check for skill updates
- `npx skills update` - Update all installed skills

**Browse skills at:** https://skills.sh/

## How to Help Users Find Skills

### Step 1: Understand What They Need

When a user asks for help with something, identify:

1. The domain (e.g., React, testing, design, deployment)
2. The specific task (e.g., writing tests, creating animations, reviewing PRs)
3. Whether this is a common enough task that a skill likely exists

### Step 2: Check the Leaderboard First

Before running a CLI search, check the [skills.sh leaderboard](https://skills.sh/) to see if a well-known skill already exists for the domain. The leaderboard ranks skills by total installs, surfacing the most popular and battle-tested options.

For example, top skills for web development include:
- `vercel-labs/agent-skills` — React, Next.js, web design (100K+ installs each)
- `anthropics/skills` — Frontend design, document processing (100K+ installs)

### Step 3: Search for Skills

If the leaderboard doesn't cover the user's need, run the find command:

```bash
npx skills find [query]
```

For example:

- User asks "how do I make my React app faster?" → `npx skills find react performance`
- User asks "can you help me with PR reviews?" → `npx skills find pr review`
- User asks "I need to create a changelog" → `npx skills find changelog`

### Step 4: Verify Quality Before Recommending

**Do not recommend a skill based solely on search results.** Always verify:

1. **Install count** — Prefer skills with 1K+ installs. Be cautious with anything under 100.
2. **Source reputation** — Official sources (`vercel-labs`, `anthropics`, `microsoft`) are more trustworthy than unknown authors.
3. **GitHub stars** — Check the source repository. A skill from a repo with <100 stars should be treated with skepticism.

### Step 5: Present Options to the User

When you find relevant skills, present them to the user with:

1. The skill name and what it does
2. The install count and source
3. The install command they can run
4. A link to learn more at skills.sh

Example response:

```
I found a skill that might help! The "react-best-practices" skill provides
React and Next.js performance optimization guidelines from Vercel Engineering.
(185K installs)

To install it:
npx skills add vercel-labs/agent-skills@react-best-practices

Learn more: https://skills.sh/vercel-labs/agent-skills/react-best-practices
```

### Step 6: Offer to Install

If the user wants to proceed, install the skill into the global skills directory so it takes effect in every workspace.

> ⚠️ **默认安装路径**：**如非用户指定**，技能应安装到全局技能目录 `$WQCODE_HOME/skills/<技能名>/`（缺省 `~/.wqcode/skills/<技能名>/`），以便所有工作区生效。
>
> - `WQCODE_HOME` 优先取环境变量；未设置时缺省为 `~/.wqcode`（Windows 为 `%USERPROFILE%\.wqcode`，对应技能目录 `C:\Users\<user>\.wqcode\skills`）。
> - 用户明确指定了安装目录（例如“装到当前工作区的 skills/ 下”“装到 D:\data\skills”）时，按用户指定的路径安装，不要再改回全局目录。
> - `$WQCODE_HOME/skills` 是预授权的信任目录，直接写入不需要审批。

**Always install through this skill's `scripts/install_skill.py`, never by calling `npx skills add` directly.** The CLI copies each skill into every agent directory it knows about (`.agents/`, `.claude/`, `.codebuddy/`, `.commandcode/`, `.continue/`, `.hermes/`, `.qoder/`, `.trae/`, `skills/`) relative to the current working directory and also writes `skills-lock.json`, so a direct call pollutes the workspace with up to nine duplicate copies and still never reaches the global skills directory. The script runs the same CLI inside a throwaway staging directory, keeps only the canonical payload, and moves it to `$WQCODE_HOME/skills/<name>`.

```bash
python scripts/install_skill.py <owner/repo> -s <skill-name>
python scripts/install_skill.py <owner/repo@skill-name>
python scripts/install_skill.py <owner/repo@skill-name> --name <new-name>   # 换目录名
python scripts/install_skill.py <owner/repo@skill-name> --force             # 覆盖同名技能
```

The script:

- resolves `$WQCODE_HOME` (env first, else `~/.wqcode`) and creates `skills/` if needed
- refuses to overwrite an existing skill unless `--force` is passed
- reports the installed path, or fails loudly when no `SKILL.md` was produced

**After the script finishes, confirm `$WQCODE_HOME/skills/<name>/SKILL.md` exists and report that path to the user.** If anything still landed inside the workspace (a stray `.agents/`, `skills-lock.json`, or agent-specific skill directories), delete those leftovers — only the global copy should remain.

`npx skills find`, `npx skills use` and `npx skills check` remain fine for searching, previewing without installing, and checking for updates; only the **install** step must go through the script.

## Common Skill Categories

When searching, consider these common categories:

| Category        | Example Queries                          |
| --------------- | ---------------------------------------- |
| Web Development | react, nextjs, typescript, css, tailwind |
| Testing         | testing, jest, playwright, e2e           |
| DevOps          | deploy, docker, kubernetes, ci-cd        |
| Documentation   | docs, readme, changelog, api-docs        |
| Code Quality    | review, lint, refactor, best-practices   |
| Design          | ui, ux, design-system, accessibility     |
| Productivity    | workflow, automation, git                |

## Tips for Effective Searches

1. **Use specific keywords**: "react testing" is better than just "testing"
2. **Try alternative terms**: If "deploy" doesn't work, try "deployment" or "ci-cd"
3. **Check popular sources**: Many skills come from `vercel-labs/agent-skills` or `ComposioHQ/awesome-claude-skills`

## When No Skills Are Found

If no relevant skills exist:

1. Acknowledge that no existing skill was found
2. Offer to help with the task directly using your general capabilities
3. Suggest the user could create their own skill with `npx skills init`

Example:

```
I searched for skills related to "xyz" but didn't find any matches.
I can still help you with this task directly! Would you like me to proceed?

If this is something you do often, you could create your own skill:
npx skills init my-xyz-skill
```
