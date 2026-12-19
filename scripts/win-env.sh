# Sourced by the deploy scripts. On Windows (Git Bash) it makes the Mac-style commands the
# scripts use (sam, jq, zip, python3.12) resolve, by writing small shims into .tools/bin
# (git-ignored) and putting that first on PATH. On macOS and Linux it does nothing.
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) ;; *) return 0 ;; esac

_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
_bin="$_root/.tools/bin"
mkdir -p "$_bin"
_la="$(cygpath -u "${LOCALAPPDATA:-$HOME/AppData/Local}")"

# python3.12: SAM builds python3.12 Lambdas and wants that exact version first on PATH.
for _p in "$_la/Programs/Python/Python312" "/c/Program Files/Python312" "/c/Python312"; do
  if [[ -x "$_p/python.exe" ]]; then
    PATH="$_p:$_p/Scripts:$PATH"
    printf '#!/usr/bin/env bash\nexec "%s/python.exe" "$@"\n' "$_p" > "$_bin/python3.12"
    printf '#!/usr/bin/env bash\nexec "%s/python.exe" "$@"\n' "$_p" > "$_bin/python3"
    break
  fi
done

# sam: Git Bash does not run .cmd files by bare name, and going through cmd.exe breaks on
# quoted paths with spaces, so call the Python that sam.cmd itself runs.
_sam="/c/Program Files/Amazon/AWSSAMCLI/runtime/python.exe"
if [[ -x "$_sam" ]]; then
  printf '#!/usr/bin/env bash\nexec "%s" -m samcli "$@"\n' "$_sam" > "$_bin/sam"
fi

# jq: winget puts it under WinGet/Packages, which is not on Git Bash's PATH until a new login.
if ! command -v jq >/dev/null 2>&1; then
  _jq="$(ls -d "$_la"/Microsoft/WinGet/Packages/jqlang.jq_*/jq.exe 2>/dev/null | head -1)"
  [[ -n "$_jq" ]] && printf '#!/usr/bin/env bash\nexec "%s" "$@"\n' "$_jq" > "$_bin/jq"
fi

# zip: Git for Windows ships without it; a tiny stand-in for "zip -qr out.zip ." using Python.
if ! command -v zip >/dev/null 2>&1; then
  cat > "$_bin/zip" <<'ZIP'
#!/usr/bin/env bash
# Minimal "zip -qr OUT.zip PATH..." for Windows, enough for scripts/deploy_web.sh.
[[ "${1:-}" == "--version" ]] && { echo "zip (python zipfile stand-in)"; exit 0; }
[[ "${1:-}" == -* ]] && shift
out="$1"; shift
exec python3.12 - "$out" "$@" <<'PY'
import os, sys, zipfile
out, paths = sys.argv[1], sys.argv[2:] or ["."]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for p in paths:
        for root, _, files in os.walk(p):
            for f in files:
                full = os.path.join(root, f)
                z.write(full, os.path.relpath(full, ".").replace(os.sep, "/"))
PY
ZIP
fi

chmod +x "$_bin"/* 2>/dev/null || true
export PATH="$_bin:$PATH"
# Git Bash rewrites args that look like POSIX paths; keep CloudWatch log groups (/aws/lambda/...) as they are.
export MSYS2_ARG_CONV_EXCL="/aws/"
unset _root _bin _la _p _jq _sam
