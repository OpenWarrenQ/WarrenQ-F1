#!/usr/bin/env python3
"""Gildata provider auth command: print Bearer token to stdout.

Reads the WarrenQ client token file (same source as
extensions/gildata/src/warrenq-login.ts):
  ~/.warrenqai/gildata-token.json
  ~/.warrenqai_test/gildata-token.json when OPENCLAW_ENV/ENV/env=dev

Priority:
  1. --file <path> / GILDATA_TOKEN_FILE if given and exists
  2. ~/.warrenqai(|_test)/gildata-token.json (.token field, BOM-tolerant)
  3. GILDATA_API_TOKEN env (passthrough for CI)

Output: token on stdout (trimmed, no extra lines) for
`model_providers.gildata.auth.command`. Tenant/user go via
env_http_headers (GILDATA_TENANT_ID/GILDATA_USER_ID); use --export
to print shell exports for those.

Exit non-zero with reason on stderr when no token found.
"""

import json
import os
import sys
from pathlib import Path


def warrenqai_dir() -> str:
    raw = (
        os.environ.get("OPENCLAW_ENV")
        or os.environ.get("ENV")
        or os.environ.get("env")
        or ""
    ).strip().lower()
    return ".warrenqai_test" if raw == "dev" else ".warrenqai"


def token_file_candidates(explicit: str | None) -> list[Path]:
    cands: list[Path] = []
    env_file = os.environ.get("GILDATA_TOKEN_FILE", "").strip()
    if explicit:
        cands.append(Path(explicit).expanduser())
    if env_file:
        cands.append(Path(env_file).expanduser())
    cands.append(Path.home() / warrenqai_dir() / "gildata-token.json")
    # Fallback to the other dir so dev/prod mismatch still resolves.
    other = ".warrenqai" if warrenqai_dir() == ".warrenqai_test" else ".warrenqai_test"
    cands.append(Path.home() / other / "gildata-token.json")
    return cands


def read_token_file(path: Path) -> dict | None:
    try:
        # utf-8-sig strips the BOM the WarrenQ C# client writes.
        text = path.read_text(encoding="utf-8-sig").strip()
    except FileNotFoundError:
        return None
    except OSError as e:
        print(f"gildata-token: cannot read {path}: {e}", file=sys.stderr)
        return None
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        print(f"gildata-token: invalid JSON in {path}: {e}", file=sys.stderr)
        return None
    if not isinstance(data, dict) or not data.get("token"):
        return None
    return data


def main(argv: list[str]) -> int:
    explicit: str | None = None
    export_mode = False
    args = argv[1:]
    if "--file" in args:
        i = args.index("--file")
        if i + 1 < len(args):
            explicit = args[i + 1]
    if "--export" in args:
        export_mode = True

    for cand in token_file_candidates(explicit):
        data = read_token_file(cand)
        if data and data.get("token"):
            token = str(data["token"]).strip()
            if not token:
                continue
            if export_mode:
                # Shell-sourceable exports for Bearer + dynamic headers.
                print(f'GILDATA_API_TOKEN="{token}"')
                if data.get("tenantId"):
                    print(f'GILDATA_TENANT_ID="{data["tenantId"]}"')
                if data.get("userId"):
                    print(f'GILDATA_USER_ID="{data["userId"]}"')
            else:
                # Auth command contract: stdout trimmed is the token.
                sys.stdout.write(token)
            return 0

    passthrough = os.environ.get("GILDATA_API_TOKEN", "").strip()
    if passthrough:
        if export_mode:
            print(f'GILDATA_API_TOKEN="{passthrough}"')
        else:
            sys.stdout.write(passthrough)
        return 0

    print(
        "gildata-token: no token found; checked "
        + ", ".join(str(p) for p in token_file_candidates(explicit))
        + " and GILDATA_API_TOKEN",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
