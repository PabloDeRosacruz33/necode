#!/usr/bin/env bash
# Keeps all AI engines on the Mac mini (all Claude Code accounts, Codex, and Google Ultra /
# Antigravity) synced to one single source of truth at ~/.necora/ai-config/.
#
# Idempotent and safe to run anytime. Runs automatically every night inside mac-mini-cleanup.sh.
#
# Usage:
#   ~/.necora/ai-config/sync.sh          syncs everything and prints a health summary
#   ~/.necora/ai-config/sync.sh --check  exits non-zero if any drift or budget overflow exists
set -uo pipefail

AI_ROOT="$HOME/.necora/ai-config"
RULES_SRC="$AI_ROOT/GLOBAL-RULES.md"
SKILLS_CODE="$AI_ROOT/skills-codigo"
SKILLS_CREATIVE="$AI_ROOT/skills-creativas"
CLAUDE_BASE="$AI_ROOT/claude-settings.base.json"
LOG_DIR="$HOME/.cache/necode-cleanup"
LOG_FILE="$LOG_DIR/ai-sync.log"
CHECK_ONLY=0
DRIFT=0

[ "${1:-}" = "--check" ] && CHECK_ONLY=1

mkdir -p "$LOG_DIR"
log() {
  local line
  line="$(date '+%F %T') $*"
  echo "$line" >>"$LOG_FILE"
  echo "$*"
}

ensure_symlink() {
  local target="$1" link_path="$2"
  if [ -L "$link_path" ] && [ "$(readlink "$link_path")" = "$target" ]; then
    return 0
  fi
  if [ "$CHECK_ONLY" = 1 ]; then
    log "DRIFT: $link_path should symlink to $target"
    DRIFT=1
    return 0
  fi
  mkdir -p "$(dirname "$link_path")"
  if [ -e "$link_path" ] && [ ! -L "$link_path" ]; then
    # Preserve any stray file/dir only if non-empty and different from target
    if [ -d "$link_path" ]; then
      rm -rf "$link_path"
    else
      rm -f "$link_path"
    fi
  fi
  ln -sfn "$target" "$link_path"
  log "LINKED: $link_path -> $target"
}

sync_skills_dir() {
  local dest_dir="$1"
  local preserve_names="$2" # space-separated names to keep untouched (e.g. "synced .system .trash")
  mkdir -p "$dest_dir"

  # 1. Link every skill from skills-codigo
  for skill_path in "$SKILLS_CODE"/*; do
    [ -d "$skill_path" ] || continue
    local name
    name="$(basename "$skill_path")"
    ensure_symlink "$skill_path" "$dest_dir/$name"
  done

  # 2. Clean up stale symlinks or stray non-coding copies in dest_dir
  for entry in "$dest_dir"/*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    local name
    name="$(basename "$entry")"
    case " $preserve_names " in
      *" $name "*) continue ;;
    esac
    # Keep symlinks that point to skills-codigo
    if [ -L "$entry" ] && [ "$(readlink "$entry")" = "$SKILLS_CODE/$name" ]; then
      continue
    fi
    if [ "$CHECK_ONLY" = 1 ]; then
      log "DRIFT: unexpected skill entry $entry"
      DRIFT=1
      continue
    fi
    # If it is a real directory not yet archived in skills-codigo or skills-creativas, archive it safely
    if [ -d "$entry" ] && [ ! -L "$entry" ]; then
      if [ ! -e "$SKILLS_CREATIVE/$name" ] && [ ! -e "$SKILLS_CODE/$name" ]; then
        mv "$entry" "$SKILLS_CREATIVE/$name"
        log "MOVED stray skill $entry -> $SKILLS_CREATIVE/$name"
      else
        rm -rf "$entry"
        log "REMOVED duplicate skill copy $entry"
      fi
    else
      rm -f "$entry"
      log "REMOVED stale symlink $entry"
    fi
  done
}

sync_claude_settings() {
  local settings_path="$1"
  node -e '
    const fs = require("fs");
    const [settingsPath, basePath, checkOnlyStr] = process.argv.slice(1);
    const checkOnly = checkOnlyStr === "1";
    const base = JSON.parse(fs.readFileSync(basePath, "utf8"));
    let cur = {};
    if (fs.existsSync(settingsPath)) {
      try { cur = JSON.parse(fs.readFileSync(settingsPath, "utf8")); } catch { cur = {}; }
    }
    const next = { ...cur };
    next.switchModelsOnFlag = base.switchModelsOnFlag;
    next.hooks = base.hooks;
    // Strip heavy global plugins (figma / vercel) so they do not inject 60+ skills into every coding thread
    if (next.enabledPlugins && typeof next.enabledPlugins === "object") {
      const cleaned = {};
      for (const [k, v] of Object.entries(next.enabledPlugins)) {
        if (/^(figma|vercel)@/i.test(k)) continue;
        cleaned[k] = v;
      }
      if (Object.keys(cleaned).length === 0) delete next.enabledPlugins;
      else next.enabledPlugins = cleaned;
    }
    const before = JSON.stringify(cur);
    const after = JSON.stringify(next);
    if (before !== after) {
      if (checkOnly) {
        console.log("DRIFT: settings differ at " + settingsPath);
        process.exit(2);
      }
      fs.writeFileSync(settingsPath, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
      console.log("SYNCED settings: " + settingsPath);
    }
  ' "$settings_path" "$CLAUDE_BASE" "$CHECK_ONLY"
  local rc=$?
  if [ "$rc" = 2 ]; then DRIFT=1; fi
}

# 1. Sync ALL Claude Code homes (~/.claude and every ~/.claude-accounts/*)
CLAUDE_HOMES=("$HOME/.claude")
if [ -d "$HOME/.claude-accounts" ]; then
  for acct in "$HOME/.claude-accounts"/*; do
    [ -d "$acct" ] && CLAUDE_HOMES+=("$acct")
  done
fi

for chome in "${CLAUDE_HOMES[@]}"; do
  [ -d "$chome" ] || continue
  ensure_symlink "$RULES_SRC" "$chome/CLAUDE.md"
  sync_skills_dir "$chome/skills" "synced .trash"
  sync_claude_settings "$chome/settings.json"
done

# 2. Sync Codex (~/.codex)
if [ -d "$HOME/.codex" ]; then
  ensure_symlink "$RULES_SRC" "$HOME/.codex/AGENTS.md"
  sync_skills_dir "$HOME/.codex/skills" ".system"
  # Ensure broken node_repl block pointing to deleted Codex.app stays out and effort is not xhigh
  if [ -f "$HOME/.codex/config.toml" ]; then
    node -e '
      const fs = require("fs");
      const [cfgPath, checkOnlyStr] = process.argv.slice(1);
      const checkOnly = checkOnlyStr === "1";
      let text = fs.readFileSync(cfgPath, "utf8");
      const orig = text;
      // Remove [mcp_servers.node_repl] and [mcp_servers.node_repl.env] sections if Codex.app is absent
      if (!fs.existsSync("/Applications/Codex.app")) {
        text = text.replace(/\n?\[mcp_servers\.node_repl(?:\.env)?\][\s\S]*?(?=\n\[|$)/g, "");
      }
      // Keep default reasoning effort at "high" instead of "xhigh"
      text = text.replace(/^model_reasoning_effort\s*=\s*"xhigh"/m, "model_reasoning_effort = \"high\"");
      text = text.replace(/\n{3,}/g, "\n\n");
      if (text !== orig) {
        if (checkOnly) {
          console.log("DRIFT: ~/.codex/config.toml has broken node_repl or xhigh effort");
          process.exit(2);
        }
        fs.writeFileSync(cfgPath, text, { mode: 0o600 });
        console.log("CLEANED: ~/.codex/config.toml");
      }
    ' "$HOME/.codex/config.toml" "$CHECK_ONLY"
    [ $? = 2 ] && DRIFT=1
  fi
fi

# 3. Sync Google Ultra / Antigravity (~/.gemini/config and ~/.necode/userdata/providers/antigravity/*/config)
if [ -d "$HOME/.gemini/config" ]; then
  ensure_symlink "$RULES_SRC" "$HOME/.gemini/config/GEMINI.md"
  sync_skills_dir "$HOME/.gemini/config/skills" ""
fi
if [ -d "$HOME/.necode/userdata/providers/antigravity" ]; then
  for agdir in "$HOME/.necode/userdata/providers/antigravity"/*; do
    [ -d "$agdir/config" ] || continue
    ensure_symlink "$RULES_SRC" "$agdir/config/GEMINI.md"
    sync_skills_dir "$agdir/config/skills" ""
  done
fi

# 4. Size-budget guardrails (warn in log if MDs grow bloated again)
check_budget() {
  local file="$1" max_bytes="$2" label="$3"
  [ -f "$file" ] || return 0
  local sz
  sz="$(wc -c < "$file" | tr -d ' ')"
  if [ "$sz" -gt "$max_bytes" ]; then
    log "WARN BUDGET: $label is ${sz}B (limit ${max_bytes}B): $file"
    [ "$CHECK_ONLY" = 1 ] && DRIFT=1
  fi
}

check_budget "$RULES_SRC" 6144 "GLOBAL-RULES.md"
check_budget "$HOME/.claude/projects/-Volumes-NecoraDev-Developer-Necora-necora-app/memory/MEMORY.md" 10240 "necora-app MEMORY.md"
check_budget "/Volumes/NecoraDev/Developer/Necora/AGENTS.md" 4096 "Necora parent AGENTS.md"

# 5. Guardrail for Necode live settings.json (keep proactive cache compaction + finite autoCompactWindow)
if [ -f "$HOME/.necode/userdata/settings.json" ]; then
  node -e '
    const fs = require("fs");
    const [p, checkOnlyStr] = process.argv.slice(1);
    const checkOnly = checkOnlyStr === "1";
    const s = JSON.parse(fs.readFileSync(p, "utf8"));
    let changed = false;
    if (s.idleCompaction !== "beforeCacheExpires") {
      s.idleCompaction = "beforeCacheExpires";
      s.compactIdleThreads = true;
      changed = true;
    }
    for (const inst of Object.values(s.providerInstances || {})) {
      if (inst && inst.driver === "claudeAgent" && inst.enabled) {
        inst.config = inst.config || {};
        if (!inst.config.autoCompactWindow || inst.config.autoCompactWindow === "") {
          inst.config.autoCompactWindow = "240000";
          changed = true;
        }
      }
    }
    if (changed) {
      if (checkOnly) {
        console.log("DRIFT: Necode settings.json lost idleCompaction or autoCompactWindow");
        process.exit(2);
      }
      const tmp = p + ".tmp." + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, p);
      console.log("REPAIRED: Necode settings.json compaction defaults");
    }
  ' "$HOME/.necode/userdata/settings.json" "$CHECK_ONLY"
  [ $? = 2 ] && DRIFT=1
fi

if [ "$CHECK_ONLY" = 1 ]; then
  if [ "$DRIFT" = 0 ]; then
    echo "OK: all AI accounts, skills, and MD budgets are clean."
    exit 0
  else
    echo "FAIL: drift detected (run ~/.necora/ai-config/sync.sh to repair)." >&2
    exit 1
  fi
fi

log "AI config sync complete."
