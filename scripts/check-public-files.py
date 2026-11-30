#!/usr/bin/env python3
"""Check the index, or an explicitly selected export tree, for unsafe public files."""

import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys


ROOT = Path(__file__).resolve().parent.parent
ROOT_LOCAL = {
    ".artifacts",
    ".codex-origin.json",
    ".decrypt-tmp",
    ".pack-backups",
    ".tmp-test",
    ".vitest-tmp",
}
LOCAL_DIRECTORIES = {".git", ".local", ".tmp", ".workbuddy", "log", "logs", "node_modules", ".pnpm-store"}
RUNTIME_FILES = {
    "web-channels.json",
    "web-cron.json",
    "web-cron.json.runs.json",
    "web-experts.json",
    "web-experts-recent.json",
    "web-feishu-accounts.json",
    "web-mcp.json",
    "web-mcp.tmp",
    "web-model-providers.json",
    "web-wecom-accounts.json",
    "web-weixin-accounts.json",
    "web-weixin-context-tokens.json",
    "web-weixin-sync.json",
    "web-workspaces.json",
}

SECRET_PATTERNS = {
    "private key": re.compile(
        rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:\r?\n|\\n)"
        rb"(?:[ \t]*[A-Za-z0-9+/=]{4,}(?:\r?\n|\\n))+"
        rb"[ \t]*-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----"
    ),
    "GitHub token": re.compile(rb"\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b"),
    "OpenAI key": re.compile(rb"\bsk-(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{30,}|[A-Za-z0-9]{48})\b"),
    "AWS access key": re.compile(rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
    "Slack token": re.compile(rb"\bxox[baprs]-[A-Za-z0-9-]{20,}\b"),
    "JWT": re.compile(rb"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{20,}\b"),
}

# Exact SHA-256 digests of upstream synthetic credentials used to test redaction.
# Match the fixture bytes only, so new credentials in the same file still fail.
PUBLIC_FIXTURES = {
    "03aafb028d538b06c4341bf8cf2a692a3c6d1f36e34e0e0b376f407c6117a246",
    "457643f44d19aed85fd756aa50cc0cd6b57376d4e8f5a72f9f85972a522002a3",
    "58c4f9f9bee0e0f8369340de944595ffcdb50d9fbb4f01ce3ef1945155fcbfdb",
    "977b7ec104fb56cc781bf9316d207e203520660807d7a5c10e4894455c43c0e1",
    "ba20eef0dcd2c4b8852c877160724cfc4f8e966d2e70bafaa8233af3a9314bf4",
    "c1eb08384ebb576c5f499de9169b5cf83297a7d383cd2fd664bf4bba850bd443",
    "c949279624806739b7927ff4da947aedb7d9a31eb45d6fd3b35216efa6672fde",
    "d50a243a9999df4ee713cb749e9b08964c7aeb8b9572bf3ed4b667f0546b36bb",
    "eb09e54db52a4ba24556deea3efe50cdcaa7a4833a584064b811baf7ebd1b61a",
    "f4ad385312b0678751f31c1c2458a1016793e688cea47a93b4167663f83b8390",
    "faaa7b43e631a9e9a3242da86d987ec050a9f0db84884dbddce714774b2f761c",
}


def path_rule(path: str) -> str | None:
    parts = PurePosixPath(path.casefold()).parts
    name = parts[-1]
    if parts[0] in ROOT_LOCAL or LOCAL_DIRECTORIES.intersection(parts):
        return "local workspace data"
    if name.startswith(".env") and name != ".env.example" and path != "web/ui/.env.test":
        return "local environment file"
    if name in RUNTIME_FILES or name.startswith(("web-experts.tmp-", "web-experts.bak.")):
        return "runtime state"
    if name.endswith((".log", ".runs.json", ".tgz", ".p12", ".pfx")):
        return "local log, archive, or key store"
    return None


def scan_content(path: str, content: bytes) -> int:
    if b"\0" in content:
        return 0
    matches = set()
    for rule, pattern in SECRET_PATTERNS.items():
        for match in pattern.finditer(content):
            fingerprint = hashlib.sha256(match[0].replace(b"\r\n", b"\n")).hexdigest()
            if path.startswith("codex-rs/") and fingerprint in PUBLIC_FIXTURES:
                continue
            matches.add((content.count(b"\n", 0, match.start()) + 1, rule))
    for line, rule in sorted(matches):
        print(f"{path}:{line}: {rule} pattern", file=sys.stderr)
    return len(matches)


def scan_index() -> int:
    top = subprocess.check_output(["git", "rev-parse", "--show-toplevel"], cwd=ROOT, text=True).strip()
    if Path(top).resolve() != ROOT:
        raise RuntimeError("run at the repository root or specify --worktree for a standalone export")

    entries = subprocess.check_output(["git", "ls-files", "--stage", "-z"], cwd=ROOT)
    findings = 0
    with subprocess.Popen(
        ["git", "cat-file", "--batch"], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE
    ) as blobs:
        if blobs.stdin is None or blobs.stdout is None:
            raise RuntimeError("cannot open Git blob stream")
        for entry in entries.split(b"\0"):
            if not entry:
                continue
            metadata, _, filename = entry.partition(b"\t")
            mode, oid, stage = metadata.split()
            path = filename.decode("utf-8", errors="backslashreplace")
            rule = path_rule(path)
            if rule or stage != b"0" or mode == b"160000":
                print(f"{path}: {rule or 'unresolved index entry or external submodule'}", file=sys.stderr)
                findings += 1
                continue
            blobs.stdin.write(oid + b"\n")
            blobs.stdin.flush()
            header = blobs.stdout.readline().split()
            if len(header) != 3 or header[1] != b"blob":
                raise RuntimeError(f"cannot read index blob for {path}")
            content = blobs.stdout.read(int(header[2]))
            if blobs.stdout.read(1) != b"\n":
                raise RuntimeError(f"incomplete index blob for {path}")
            findings += scan_content(path, content)
        blobs.stdin.close()
        if blobs.wait() != 0:
            raise RuntimeError("Git blob scan failed")
    return findings


def scan_worktree() -> int:
    findings = 0
    for directory, dirs, files in os.walk(ROOT):
        for name in sorted(dirs + files):
            file = Path(directory, name)
            path = file.relative_to(ROOT).as_posix()
            rule = path_rule(path)
            if rule or file.is_symlink():
                print(f"{path}: {rule or 'symbolic link in export'}", file=sys.stderr)
                findings += 1
                if name in dirs:
                    dirs.remove(name)
            elif name in files:
                findings += scan_content(path, file.read_bytes())
    return findings


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worktree", action="store_true", help="scan all files in a standalone export")
    args = parser.parse_args()
    try:
        findings = scan_worktree() if args.worktree else scan_index()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"Public file check could not finish: {error}", file=sys.stderr)
        return 2
    if findings:
        print(f"Public file check found {findings} issue(s).", file=sys.stderr)
        return 1
    print("Public file check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
