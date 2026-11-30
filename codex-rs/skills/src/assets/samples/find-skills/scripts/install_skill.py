#!/usr/bin/env python3
"""Install an Agent Skill into the global `$WQCODE_HOME/skills` directory.

The upstream `npx skills add` CLI drops a copy of every installed skill into
every agent directory it knows about (`.agents`, `.claude`, `.codebuddy`,
`.commandcode`, `.continue`, `.hermes`, `.qoder`, `.trae`, `skills/`) relative
to the current working directory, and also writes a `skills-lock.json`. Running
it inside a user workspace therefore pollutes the workspace and never lands in
the global skills directory this environment actually scans.

This wrapper runs the CLI inside a throwaway staging directory and copies only
the real skill payload into `$WQCODE_HOME/skills/<name>`, so exactly one copy
exists and it is globally visible in every workspace.

Usage:
    install_skill.py <owner/repo[@skill]> [options]

Examples:
    install_skill.py vercel-labs/agent-skills -s vercel-react-best-practices
    install_skill.py vercel-labs/agent-skills@vercel-react-best-practices
    install_skill.py notion --name notion
    install_skill.py vercel-labs/agent-skills@vercel-react-best-practices --force
"""

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

SKILL_FILE = "SKILL.md"
DEFAULT_CODEX_HOME_DIR = ".wqcode"
# The CLI writes the canonical payload here; every other location is a
# per-agent copy (or symlink) of the same directory.
CANONICAL_RELATIVE_DIR = Path(".agents") / "skills"


def codex_home() -> Path:
    """Resolve `$WQCODE_HOME`, defaulting to `~/.wqcode`."""
    configured = os.environ.get("WQCODE_HOME", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    return (Path.home() / DEFAULT_CODEX_HOME_DIR).resolve()


def split_spec(spec: str) -> tuple[str, str | None]:
    """Split `owner/repo[@skill]` into the CLI package and an optional skill name.

    A trailing `@...` is treated as a skill selector only when it does not look
    like part of a path (i.e. it carries no `/`).
    """
    spec = spec.strip()
    if not spec:
        raise SystemExit("error: empty package spec")

    at = spec.rfind("@")
    if at > 0:
        candidate = spec[at + 1 :]
        if candidate and "/" not in candidate:
            return spec[:at], candidate
    return spec, None


def skill_name_from_frontmatter(skill_dir: Path) -> str | None:
    """Return the `name:` field of a SKILL.md frontmatter, if present."""
    try:
        text = (skill_dir / SKILL_FILE).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None

    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None

    for line in lines[1:]:
        stripped = line.strip()
        if stripped == "---":
            break
        if stripped.startswith("name:"):
            value = stripped[len("name:") :].strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
                value = value[1:-1].strip()
            return value or None
    return None


def find_installed_skills(staging: Path) -> list[Path]:
    """Collect every installed skill payload inside the staging directory.

    The CLI layout is `<staging>/.agents/skills/<name>`, but fall back to a full
    scan so an upstream layout change does not break the install.
    """
    canonical = staging / CANONICAL_RELATIVE_DIR
    if canonical.is_dir():
        found = sorted(child for child in canonical.iterdir() if (child / SKILL_FILE).is_file())
        if found:
            return found

    fallback = set()
    for skill_file in staging.rglob(SKILL_FILE):
        parent = skill_file.parent
        if parent == staging:
            continue
        fallback.add(parent)
    return sorted(fallback)


def prune_install_metadata(skill_dir: Path) -> None:
    """Drop per-repo metadata that does not belong to an installed skill."""
    for name in ("skills-lock.json", ".git"):
        candidate = skill_dir / name
        if candidate.is_dir():
            shutil.rmtree(candidate, ignore_errors=True)
        elif candidate.exists():
            candidate.unlink()


def install(source: Path, destination: Path, force: bool) -> None:
    """Move a staged skill into place, refusing to clobber without `--force`."""
    if destination.exists():
        if not force:
            raise SystemExit(
                f"error: {destination} already exists; pass --force to replace it"
            )
        shutil.rmtree(destination)

    destination.parent.mkdir(parents=True, exist_ok=True)
    # Stage the copy next to the target so the final rename stays atomic.
    staging_target = destination.with_name(destination.name + ".installing")
    if staging_target.exists():
        shutil.rmtree(staging_target)
    shutil.copytree(source, staging_target, symlinks=True)
    prune_install_metadata(staging_target)
    staging_target.rename(destination)


def run_cli(package: str, skill: str | None, staging: Path) -> None:
    """Run `npx skills add` inside the staging directory."""
    npx = shutil.which("npx")
    if npx is None:
        raise SystemExit(
            "error: `npx` was not found on PATH; Node.js is required to install skills"
        )

    command = [npx, "--yes", "skills@latest", "add", package, "-y", "--copy"]
    if skill:
        command.extend(["-s", skill])

    print(f"+ {' '.join(command)}   (cwd={staging})", flush=True)
    result = subprocess.run(command, cwd=staging, check=False)
    if result.returncode != 0:
        raise SystemExit(f"error: `skills add` failed with exit code {result.returncode}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Install an Agent Skill into the global $WQCODE_HOME/skills directory "
            "without polluting the current workspace."
        )
    )
    parser.add_argument(
        "package",
        help="Package spec, e.g. owner/repo, owner/repo@skill, or a skill URL",
    )
    parser.add_argument(
        "-s",
        "--skill",
        default=None,
        help="Skill name inside the package (overrides the @skill suffix)",
    )
    parser.add_argument(
        "--name",
        default=None,
        help="Install under this directory name instead of the skill's own name",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Replace an existing skill with the same name",
    )
    args = parser.parse_args()

    package, inline_skill = split_spec(args.package)
    requested_skill = args.skill or inline_skill

    home = codex_home()
    skills_root = home / "skills"
    skills_root.mkdir(parents=True, exist_ok=True)

    # Fail fast when the target name is already known: running the CLI first
    # would download the whole repository only to refuse the copy at the end.
    known_name = args.name or requested_skill
    if known_name and not args.force:
        existing = skills_root / known_name
        if existing.exists():
            raise SystemExit(
                f"error: {existing} already exists; pass --force to replace it"
            )

    staging = Path(tempfile.mkdtemp(prefix="wqcode-skill-install-"))
    try:
        run_cli(package, requested_skill, staging)

        installed = find_installed_skills(staging)
        if not installed:
            raise SystemExit(
                "error: the CLI reported success but no SKILL.md was produced; "
                "nothing was installed"
            )
        if len(installed) > 1:
            names = ", ".join(sorted(path.name for path in installed))
            raise SystemExit(
                "error: several skills were installed at once "
                f"({names}); re-run with -s <skill> to pick exactly one"
            )

        source = installed[0]
        resolved_name = args.name or skill_name_from_frontmatter(source) or source.name
        if not resolved_name or "/" in resolved_name or "\\" in resolved_name:
            raise SystemExit(f"error: invalid skill name `{resolved_name}`")

        destination = skills_root / resolved_name
        install(source, destination, args.force)
    finally:
        shutil.rmtree(staging, ignore_errors=True)

    print()
    print(f"installed: {destination}")
    print(f"visible to every workspace (scanned as {skills_root})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
